// Consola interactiva: expresión facial, voz real, proveedores y prueba en vivo.
// Todo lo que muestra sale de /api o de una llamada real al modelo.
(() => {
  'use strict';

  const STORE = { provider: 'glenis.provider', session: 'glenis.session', theme: 'glenis.theme' };

  const EMOTIONS = [
    {
      id: 'serena',
      name: 'Serena',
      glyph: '◠',
      desc: 'Equilibrio estable, lista para conversar contigo.',
      tone: 'sereno y claro',
      intensity: 60,
      face: { eyeRy: 15, mouth: 'M118 186 Q150 200 182 186', brow: [0, 0] },
    },
    {
      id: 'alegria',
      name: 'Alegría',
      glyph: '◡',
      desc: 'Respuestas con energía y entusiasmo contenido.',
      tone: 'cálido y optimista',
      intensity: 88,
      face: { eyeRy: 9, mouth: 'M112 178 Q150 214 188 178', brow: [-6, -6] },
    },
    {
      id: 'curiosidad',
      name: 'Curiosidad',
      glyph: '?',
      desc: 'Pregunta antes de afirmar; explora el problema.',
      tone: 'curioso, con preguntas concretas',
      intensity: 74,
      face: { eyeRy: 17, mouth: 'M138 188 Q150 196 162 188', brow: [-10, 0] },
    },
    {
      id: 'empatia',
      name: 'Empatía',
      glyph: '♡',
      desc: 'Cuida el tono y reconoce lo que cuesta.',
      tone: 'empático y paciente',
      intensity: 80,
      face: { eyeRy: 12, mouth: 'M120 190 Q150 202 180 190', brow: [4, 4] },
    },
    {
      id: 'sorpresa',
      name: 'Sorpresa',
      glyph: '!',
      desc: 'Marca lo inesperado en lugar de disimularlo.',
      tone: 'sorprendido y directo',
      intensity: 92,
      face: { eyeRy: 19, mouth: 'M138 186 Q150 206 162 186 Q150 170 138 186', brow: [-12, -12] },
    },
    {
      id: 'enfoque',
      name: 'Enfoque',
      glyph: '◎',
      desc: 'Va al dato, al paso siguiente y a la prueba.',
      tone: 'técnico y sin rodeos',
      intensity: 96,
      face: { eyeRy: 8, mouth: 'M126 190 L174 190', brow: [8, 8] },
    },
  ];

  const PROVIDER_TAGS = {
    groq: 'gratis',
    openrouter: ':free',
    gemini: 'flash',
    huggingface: 'OSS',
    together: 'llama',
    cerebras: 'rápido',
    ollama: 'local',
    publico: 'abierto',
  };

  const ROUTES = [
    { verb: 'GET', path: '/api/status', desc: 'Salud, proveedor y memoria del servidor' },
    { verb: 'GET', path: '/api/providers', desc: 'Motores compatibles OpenAI, sin claves' },
    { verb: 'POST', path: '/api/chat', desc: 'Conversación con memoria por sesión' },
    { verb: 'POST', path: '/api/check', desc: 'Prueba real de conexión al motor' },
    { verb: 'GET', path: '/api/knowledge', desc: 'GlenisDB: investigaciones y propuestas' },
    { verb: 'GET', path: '/api/repo', desc: 'Commits y PRs del repositorio público' },
    { verb: 'POST', path: '/api/orbit/deploy', desc: 'Despliegue orbital simulado' },
    { verb: 'GET', path: '/api/orbit/state', desc: 'Constelación y telemetría actual' },
  ];

  const state = {
    providers: [],
    activeProvider: null,
    provider: { baseUrl: '', model: '', apiKey: '' },
    emotion: 'serena',
    tts: false,
    lastAnswer: '',
    sessionId: null,
    camera: { stream: null, active: false },
    snapshot: null,
    handsFree: false,
    voiceSample: null,
    sampleAudio: null,
    sampleUrl: null,
    cloneVoiceId: null,
    naturalAudio: null,
    useGemini: false,
    cloneAudio: null,
    useClone: false,
  };

  const voz = window.GlenisVoz;

  const $ = (selector) => document.querySelector(selector);

  function store(key, value) {
    try {
      if (value === undefined) return localStorage.getItem(key);
      localStorage.setItem(key, value);
      return value;
    } catch {
      return null;
    }
  }

  function load() {
    state.sessionId = store(STORE.session) || crypto.randomUUID();
    store(STORE.session, state.sessionId);
    state.emotion = store('glenis.emotion') || 'serena';
    state.tts = store('glenis.tts') === '1';
    state.handsFree = store('glenis.handsfree') !== '0';
    try {
      const saved = JSON.parse(store(STORE.provider) || 'null');
      if (saved) state.provider = { baseUrl: saved.baseUrl || '', model: saved.model || '', apiKey: saved.apiKey || '' };
    } catch { /* almacenamiento bloqueado */ }
    const theme = store(STORE.theme) || 'dark';
    document.documentElement.dataset.theme = theme;
  }

  /* ---------- Expresión facial ---------- */

  function drawFace(emotion) {
    const face = emotion.face;
    document.querySelectorAll('[data-eye]').forEach((eye) => {
      eye.setAttribute('ry', String(face.eyeRy));
      eye.setAttribute('rx', String(face.eyeRy > 14 ? 13 : 14));
    });
    $('[data-mouth]').setAttribute('d', face.mouth);
    const brows = document.querySelectorAll('[data-brow]');
    brows.forEach((brow, index) => {
      const base = index === 0 ? 'M99 106 Q112 100 125 104' : 'M175 104 Q188 100 201 106';
      const shift = face.brow[index] || 0;
      const [x1, y1, cx, cy, x2, y2] = base.match(/-?\d+/g).map(Number);
      brow.setAttribute('d', `M${x1} ${y1 + shift} Q${cx} ${cy + shift} ${x2} ${y2 + shift}`);
    });
    $('#glenis-face').dataset.emotion = emotion.id;
    $('#stage-glyph').textContent = emotion.glyph;
    $('#stage-name').textContent = emotion.name;
    $('#stage-desc').textContent = emotion.desc;
    $('#stage-intensity').textContent = emotion.intensity + '%';
    $('#tone-line').textContent = `Tono activo: ${emotion.name} · intensidad ${emotion.intensity}%`;
    $('#expression-sync').textContent = 'Sincronizada';
  }

  function renderChips() {
    const container = $('#emotion-chips');
    container.innerHTML = '';
    EMOTIONS.forEach((emotion) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chip';
      button.dataset.emotion = emotion.id;
      button.setAttribute('aria-pressed', String(emotion.id === state.emotion));
      button.innerHTML = '<span class="glyph" aria-hidden="true">' + emotion.glyph + '</span>' + emotion.name;
      button.addEventListener('click', () => {
        state.emotion = emotion.id;
        store('glenis.emotion', emotion.id);
        container.querySelectorAll('.chip').forEach((chip) => {
          chip.setAttribute('aria-pressed', String(chip.dataset.emotion === emotion.id));
        });
        drawFace(emotion);
      });
      container.appendChild(button);
    });
  }

  function currentEmotion() {
    return EMOTIONS.find((emotion) => emotion.id === state.emotion) || EMOTIONS[0];
  }

  /* ---------- Voz y micrófono ---------- */

  function renderVoice() {
    const button = $('#voice-toggle');
    button.setAttribute('aria-pressed', String(state.tts));
    button.disabled = !voz.canSpeak();
    $('#voice-icon-on').hidden = !state.tts;
    $('#voice-icon-off').hidden = state.tts;
    if (!voz.canSpeak()) button.title = 'Este navegador no expone voz (speechSynthesis)';
    const mic = $('#mic-btn');
    mic.disabled = !voz.canListen();
    if (!voz.canListen()) mic.title = 'Este navegador no expone micrófono (SpeechRecognition)';
  }

  function speechStatus(text, kind) {
    const node = $('#speech-status');
    node.className = 'hint small' + (kind ? ' ' + kind : '');
    node.textContent = text;
  }

  function speak(text, { thenListen = false } = {}) {
    if (!text) return;
    if (state.tts && state.useClone && state.cloneVoiceId) {
      speakCloned(text, { thenListen });
      return;
    }
    if (state.tts && state.useGemini) {
      speakNatural(text, { thenListen });
      return;
    }
    if (!voz.canSpeak()) return;
    if (state.tts) {
      voz.speak(text, {
        onEnd: () => {
          if (thenListen && state.handsFree) startListening();
        },
      });
    } else if (thenListen && state.handsFree) {
      startListening();
    }
  }

  function setMicPressed(pressed, label) {
    $('#mic-btn').setAttribute('aria-pressed', String(pressed));
    $('#mic-label').textContent = pressed ? (label || 'Escuchando…') : 'Hablar';
    const mobile = $('#m-mic');
    if (mobile) mobile.setAttribute('aria-pressed', String(pressed));
  }

  function dictateWithBrowser() {
    const started = voz.listen({
      lang: 'es-ES',
      continuous: true,
      onPartial: (text) => {
        $('#live-prompt').value = text;
        speechStatus('Escuchando: ' + text);
      },
      onFinal: (text) => {
        voz.stop();
        setMicPressed(false);
        $('#live-prompt').value = text;
        speechStatus('Entendido: «' + text + '»');
        sendPrompt(null, text, state.snapshot);
      },
      onError: (message) => {
        setMicPressed(false);
        speechStatus(message + ' Paso a grabar el audio directamente.', 'error');
        recordAndTranscribe();
      },
      onEnd: () => setMicPressed(false),
    });
    if (started) {
      setMicPressed(true);
      speechStatus('Escuchando… habla ahora. Pulsa otra vez para cancelar.');
    }
  }

  async function recordAndTranscribe() {
    if (!voz.canRecord()) {
      speechStatus('Este navegador no puede grabar audio. Escribe el mensaje o usa Chrome.', 'error');
      return;
    }
    const started = await voz.startRecording({
      maxMs: 20000,
      onLevel: (level) => {
        const percent = Math.round(level * 100);
        speechStatus(`Grabando… nivel ${percent}%. Pulsa otra vez para enviar.`);
        $('#mic-btn').style.setProperty('--level', percent + '%');
        const bar = $('#mic-level');
        if (bar) bar.style.width = Math.max(2, percent) + '%';
      },
      onStop: (blob) => {
        setMicPressed(false);
        const bar = $('#mic-level');
        if (bar) bar.style.width = '0%';
        transcribeAndSend(blob);
      },
      onError: (message) => {
        setMicPressed(false);
        speechStatus(message, 'error');
      },
    });
    if (started) {
      setMicPressed(true, 'Grabando…');
      speechStatus(
        (store(NATURAL_KEY) || '').trim()
          ? 'Grabando. Pulsa otra vez para enviar: Gemini lo pasa a texto y te contesto.'
          : 'Grabando. Para pasarlo a texto, pega tu clave gratuita de Gemini en «Voz natural» o la de Groq en Motores.',
      );
    }
  }

  async function transcribeAndSend(blob) {
    if (!blob || !blob.size) {
      speechStatus('La grabación salió vacía: revisa el micrófono elegido en el sistema.', 'error');
      return;
    }
    // Con la clave gratuita de Gemini el dictado funciona en cualquier navegador,
    // incluso donde SpeechRecognition no existe (iPhone).
    const geminiKey = (store(NATURAL_KEY) || '').trim();
    if (geminiKey) {
      speechStatus('Pasando tu voz a texto con Gemini…');
      try {
        const text = await voz.transcribeNatural(blob, { key: geminiKey, lang: 'es' });
        $('#live-prompt').value = text;
        speechStatus('Entendido: «' + text + '»');
        sendPrompt(null, text, state.snapshot);
        return;
      } catch (err) {
        speechStatus((err.message || 'Gemini no pudo transcribir.') + ' Intento con el motor de Motores…', 'error');
      }
    }
    if (!isCustom()) {
      speechStatus(
        `Grabé ${Math.round(blob.size / 1024)} KB de audio y no puedo pasarlo a texto. `
        + 'Pega tu clave gratuita de Gemini en «Voz natural» y el dictado funcionará aquí mismo, '
        + 'o elige Groq en Motores y usa su Whisper.',
        'error',
      );
      return;
    }
    speechStatus('Transcribiendo el audio con el motor…');
    try {
      const text = await voz.transcribe(blob, { headers: providerHeaders(), lang: 'es' });
      $('#live-prompt').value = text;
      speechStatus('Entendido: «' + text + '»');
      sendPrompt(null, text, state.snapshot);
    } catch (err) {
      const hint = err.code === 'NO_KEY' || err.code === 'STT_PROVIDER'
        ? ' Revisa la clave y que el proveedor tenga Whisper (Groq, OpenAI, Together).'
        : '';
      speechStatus(err.message + hint, 'error');
    }
  }

  function enableVoiceForReply() {
    if (state.tts) return;
    state.tts = true;
    store('glenis.tts', '1');
    renderVoice();
    $('#m-spk').setAttribute('aria-pressed', 'true');
  }

  function toggleMic() {
    if (voz.isRecording()) {
      voz.stopRecording();
      return;
    }
    if ($('#mic-btn').getAttribute('aria-pressed') === 'true') {
      voz.stop();
      setMicPressed(false);
      speechStatus('Escucha cancelada.');
      return;
    }
    enableVoiceForReply();
    if (isCustom()) {
      recordAndTranscribe();
      return;
    }
    if (voz.canListen()) {
      dictateWithBrowser();
      return;
    }
    recordAndTranscribe();
  }

  /* ---------- Muestra de voz de referencia ---------- */

  const SAMPLE_STORE = 'glenis.voicesample';
  const VOICE_DB = { name: 'glenis-voice', store: 'samples', key: 'reference' };
  // Un archivo de 12 MB o más es normal (notas de voz largas). IndexedDB guarda
  // blobs sin el 33 % extra de base64 y con cuota de disco, no de 5 MB.
  const SAMPLE_MAX_BYTES = 60 * 1024 * 1024;
  const SAMPLE_TEXT = 'Hola, soy Glenis IA. Esta es la voz asignada a la consola interactiva. '
    + 'Puedes cambiar el tono, dictarme con el micrófono o asignarme tu propio audio de referencia.';

  const NATURAL_KEY = 'glenis.key.gemini';
  const NATURAL_VOICE = 'glenis.voice.gemini';
  const NATURAL_USE = 'glenis.usegemini';
  const CLONE_KEY = 'glenis.key.elevenlabs';
  const CLONE_ID = 'glenis.voiceid';
  const CLONE_USE = 'glenis.usarclone';

  function formatSize(bytes) {
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    return Math.round(bytes / 1024) + ' KB';
  }

  function openVoiceDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error('sin indexeddb'));
        return;
      }
      const request = indexedDB.open(VOICE_DB.name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(VOICE_DB.store);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('no se pudo abrir indexeddb'));
    });
  }

  async function dbPut(record) {
    const db = await openVoiceDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(VOICE_DB.store, 'readwrite');
      tx.objectStore(VOICE_DB.store).put(record, VOICE_DB.key);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error || new Error('fallo al guardar')); };
    });
  }

  async function dbGet() {
    const db = await openVoiceDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(VOICE_DB.store, 'readonly');
      const request = tx.objectStore(VOICE_DB.store).get(VOICE_DB.key);
      request.onsuccess = () => { db.close(); resolve(request.result || null); };
      request.onerror = () => { db.close(); reject(request.error || new Error('fallo al leer')); };
    });
  }

  async function dbDelete() {
    const db = await openVoiceDb();
    return new Promise((resolve) => {
      const tx = db.transaction(VOICE_DB.store, 'readwrite');
      tx.objectStore(VOICE_DB.store).delete(VOICE_DB.key);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); resolve(); };
    });
  }

  function dataUrlToBlob(dataUrl) {
    const [head, body] = String(dataUrl).split(',');
    const mime = /:(.*?);/.exec(head) ? /:(.*?);/.exec(head)[1] : 'audio/mpeg';
    const binary = atob(body || '');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  async function loadSample() {
    // Migración: versiones anteriores guardaban base64 en localStorage (tope 5 MB).
    try {
      const raw = localStorage.getItem(SAMPLE_STORE);
      if (raw) {
        const previous = JSON.parse(raw);
        if (previous && previous.data) {
          const blob = dataUrlToBlob(previous.data);
          await dbPut({ name: previous.name, size: blob.size, type: previous.type || blob.type, blob });
        }
        localStorage.removeItem(SAMPLE_STORE);
      }
    } catch {
      localStorage.removeItem(SAMPLE_STORE);
    }
    try {
      const record = await dbGet();
      if (record && record.blob) {
        state.voiceSample = { ...record, backend: 'indexeddb' };
      }
    } catch {
      state.voiceSample = null;
    }
  }

  function renderSample() {
    const status = $('#voice-sample-status');
    const clear = $('#voice-clear');
    if (state.voiceSample) {
      status.textContent = state.voiceSample.name + ' · ' + formatSize(state.voiceSample.size);
      clear.hidden = false;
      $('#voice-note').textContent = 'Audio guardado en este navegador (IndexedDB). Se reproduce tal cual; no se sube al servidor.';
    } else {
      status.textContent = 'voz del sistema · sintetizada';
      clear.hidden = true;
      $('#voice-note').textContent = voz.canSpeak()
        ? 'Sin archivo, la muestra se lee con la voz del sistema. Si asignas un audio, se guarda en este navegador y se reproduce tal cual.'
        : 'Este navegador no expone voz (speechSynthesis). Puedes asignar un archivo de audio para tener una muestra.';
    }
    $('#voice-sample-btn').setAttribute('aria-pressed', 'false');
  }

  function playSample() {
    const button = $('#voice-sample-btn');
    if (state.sampleAudio) {
      state.sampleAudio.pause();
      if (state.sampleUrl) URL.revokeObjectURL(state.sampleUrl);
      state.sampleAudio = null;
      state.sampleUrl = null;
      button.setAttribute('aria-pressed', 'false');
      return;
    }
    if (state.voiceSample) {
      let src = state.voiceSample.data;
      if (state.voiceSample.blob) {
        state.sampleUrl = URL.createObjectURL(state.voiceSample.blob);
        src = state.sampleUrl;
      }
      const audio = new Audio(src);
      state.sampleAudio = audio;
      button.setAttribute('aria-pressed', 'true');
      const release = () => {
        state.sampleAudio = null;
        if (state.sampleUrl) URL.revokeObjectURL(state.sampleUrl);
        state.sampleUrl = null;
        button.setAttribute('aria-pressed', 'false');
      };
      audio.onended = release;
      audio.onerror = () => {
        release();
        voiceMessage('No se pudo reproducir ese audio. Prueba a convertirlo a mp3 o wav.', 'error');
      };
      audio.play().catch(() => {
        release();
        voiceMessage('Muestra lista. Pulsa ▶ para oírla (el navegador no permite sonar sin tu toque).', 'ok');
      });
      return;
    }
    if (!voz.canSpeak()) {
      voiceMessage('Sin archivo y sin voz del sistema: asigna un audio de referencia.', 'error');
      return;
    }
    button.setAttribute('aria-pressed', 'true');
    voz.speak(SAMPLE_TEXT, { onEnd: () => button.setAttribute('aria-pressed', 'false') });
  }

  function voiceMessage(text, kind) {
    const note = $('#voice-note');
    if (!note) return;
    note.textContent = text;
    note.classList.toggle('error', kind === 'error');
    note.classList.toggle('ok', kind !== 'error');
  }

  async function assignSample(file) {
    if (!file) return;
    if (!voz.isAudioFile(file.name, file.type)) {
      voiceMessage(
        '«' + file.name + '» no parece audio (' + (file.type || 'sin tipo') + '). Usa mp3, wav, ogg, m4a, opus, webm o flac.',
        'error',
      );
      return;
    }
    if (!file.size) {
      voiceMessage('Ese archivo está vacío (0 bytes). Elige otro.', 'error');
      return;
    }
    if (file.size > SAMPLE_MAX_BYTES) {
      voiceMessage(
        'El audio pesa ' + formatSize(file.size) + ' y el máximo es ' + formatSize(SAMPLE_MAX_BYTES) + '.',
        'error',
      );
      return;
    }

    $('#voice-sample-status').textContent = 'guardando ' + file.name + ' (' + formatSize(file.size) + ')…';
    const record = { name: file.name, size: file.size, type: file.type || '', blob: file };
    try {
      await dbPut(record);
      state.voiceSample = { ...record, backend: 'indexeddb' };
      renderSample();
      cloneReady();
      voiceMessage('Muestra asignada: ' + file.name + ' (' + formatSize(file.size) + '). Pulsa ▶ para oírla.');
    } catch (err) {
      voiceMessage(
        'No se pudo guardar el audio: ' + (err && err.message ? err.message : 'error de almacenamiento')
        + '. Se queda cargado solo en esta pestaña; pulsa ▶ para comprobarlo.',
        'error',
      );
      state.voiceSample = { ...record, backend: 'memoria' };
      renderSample();
    }
    playSample();
  }

  // Diagnóstico sin devtools: /consola.html?voicecheck=1[&mb=12] asigna un WAV
  // real del tamaño pedido y escribe el resultado en la nota de la tarjeta.
  function makeTestWav(seconds) {
    const rate = 8000;
    const total = Math.floor(rate * seconds);
    const buffer = new ArrayBuffer(44 + total * 2);
    const view = new DataView(buffer);
    const write = (offset, text) => {
      for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
    };
    write(0, 'RIFF');
    view.setUint32(4, 36 + total * 2, true);
    write(8, 'WAVEfmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    write(36, 'data');
    view.setUint32(40, total * 2, true);
    for (let i = 0; i < total; i += 1) {
      view.setInt16(44 + i * 2, Math.sin((2 * Math.PI * 440 * i) / rate) * 0.3 * 32767, true);
    }
    return new Blob([buffer], { type: 'audio/wav' });
  }

  async function runVoiceCheck() {
    const mb = Number((/[?&]mb=([\d.]+)/.exec(location.search) || [])[1] || 0.4);
    const seconds = Math.max(0.4, (mb * 1024 * 1024) / 16000);
    const blob = makeTestWav(seconds);
    await assignSample(new File([blob], 'prueba_glenis_' + formatSize(blob.size) + '.wav', { type: 'audio/wav' }));
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const status = $('#voice-sample-status').textContent.trim();
    const stored = state.voiceSample ? state.voiceSample.backend : 'nada';
    voiceMessage('Prueba: ' + status + ' | guardado=' + stored, 'ok');
    console.log('[voicecheck]', status, stored);
  }

  function clearSample() {
    if (state.sampleAudio) {
      state.sampleAudio.pause();
      state.sampleAudio = null;
    }
    if (state.sampleUrl) {
      URL.revokeObjectURL(state.sampleUrl);
      state.sampleUrl = null;
    }
    localStorage.removeItem(SAMPLE_STORE);
    dbDelete().catch(() => {});
    state.voiceSample = null;
    renderSample();
    cloneReady();
    speechStatus('Muestra quitada: vuelve la voz del sistema.');
  }

  /* ---------- Voz clonada (ElevenLabs) ---------- */

  function cloneNote(text, kind) {
    const note = $('#clone-note');
    if (!note) return;
    note.textContent = text;
    note.classList.toggle('error', kind === 'error');
    note.classList.toggle('ok', kind !== 'error');
  }

  function cloneReady() {
    const button = $('#clone-btn');
    button.disabled = !state.voiceSample || state.cloneBusy === true;
  }

  function renderClone() {
    if (!$('#clone-status')) return;
    $('#clone-status').textContent = state.cloneVoiceId ? 'voz lista' : 'sin voz';
    $('#clone-use').disabled = !state.cloneVoiceId;
    $('#clone-use').checked = Boolean(state.cloneVoiceId && state.useClone);
    cloneReady();
  }

  function stopCloned() {
    if (state.cloneAudio) {
      state.cloneAudio.pause();
      state.cloneAudio = null;
    }
  }

  async function speakCloned(text, { thenListen = false } = {}) {
    const key = (store(CLONE_KEY) || '').trim();
    if (!key || !state.cloneVoiceId) {
      cloneNote('Falta la clave de ElevenLabs o la voz clonada.', 'error');
      return;
    }
    stopCloned();
    try {
      const res = await fetch('/api/voice/tts', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-voice-key': key },
        body: JSON.stringify({ text, voiceId: state.cloneVoiceId, modelId: 'eleven_multilingual_v2' }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        cloneNote(data.error || ('No se pudo leer con tu voz (' + res.status + ').'), 'error');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      state.cloneAudio = audio;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        state.cloneAudio = null;
        if (thenListen && state.handsFree) startListening();
      };
      audio.play().catch(() => {
        URL.revokeObjectURL(url);
        cloneNote('El navegador no deja sonar sin tu toque: pulsa ▶ o «Leer en voz alta».', 'error');
      });
    } catch (err) {
      cloneNote('Falló la lectura con tu voz: ' + (err && err.message ? err.message : 'error de red'), 'error');
    }
  }

  function stopNatural() {
    if (!state.naturalAudio) return;
    try {
      state.naturalAudio.pause();
    } catch {
      /* el audio ya terminó */
    }
    state.naturalAudio = null;
  }

  function naturalNote(text, kind) {
    const node = $('#natural-note');
    node.className = 'hint small' + (kind ? ' ' + kind : '');
    node.textContent = text;
  }

  async function speakNatural(text, { thenListen = false } = {}) {
    const key = (store(NATURAL_KEY) || '').trim();
    if (!key) {
      naturalNote('Falta tu API key de Gemini para usar esta voz.', 'error');
      if (!voz.canSpeak()) return;
      voz.speak(text, { onEnd: () => { if (thenListen && state.handsFree) startListening(); } });
      return;
    }
    stopNatural();
    try {
      const res = await fetch('/api/voice/tts', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-voice-key': key },
        body: JSON.stringify({ engine: 'gemini', voice: store(NATURAL_VOICE) || 'Kore', text }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        naturalNote(data.error || ('Gemini no pudo leer (' + res.status + ').'), 'error');
        if (voz.canSpeak()) voz.speak(text, { onEnd: () => { if (thenListen && state.handsFree) startListening(); } });
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      state.naturalAudio = audio;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        state.naturalAudio = null;
        if (thenListen && state.handsFree) startListening();
      };
      audio.play().catch(() => {
        URL.revokeObjectURL(url);
        naturalNote('El navegador no deja sonar sin tu toque: pulsa «Probar voz».', 'error');
      });
    } catch (err) {
      naturalNote('Falló la lectura con Gemini: ' + (err && err.message ? err.message : 'error de red'), 'error');
    }
  }

  async function cloneMyVoice() {
    const key = ($('#clone-key').value || '').trim();
    if (!key) {
      cloneNote('Pega primero tu API key de ElevenLabs.', 'error');
      return;
    }
    store(CLONE_KEY, key);
    if (!state.voiceSample || !state.voiceSample.blob) {
      cloneNote('Asigna primero tu audio en la tarjeta de arriba.', 'error');
      return;
    }
    if (state.voiceSample.size > 25 * 1024 * 1024) {
      cloneNote('ElevenLabs acepta muestras de hasta 25 MB.', 'error');
      return;
    }
    state.cloneBusy = true;
    cloneReady();
    $('#clone-status').textContent = 'creando…';
    cloneNote('Enviando tu muestra a ElevenLabs… puede tardar unos segundos.');
    try {
      const res = await fetch('/api/voice/clone', {
        method: 'POST',
        headers: {
          'content-type': state.voiceSample.type || 'audio/mpeg',
          'x-voice-key': key,
          'x-voice-name': encodeURIComponent(state.voiceSample.name || 'Glenis'),
        },
        body: state.voiceSample.blob,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        cloneNote(data.error || ('ElevenLabs no aceptó la muestra (' + res.status + ').'), 'error');
        $('#clone-status').textContent = 'sin voz';
        return;
      }
      state.cloneVoiceId = data.voiceId;
      store(CLONE_ID, data.voiceId);
      state.useClone = true;
      store(CLONE_USE, '1');
      renderClone();
      cloneNote('Voz creada con tu muestra. Se leerá con tu timbre desde ahora.', 'ok');
      speakCloned('Hola, soy Glenis IA hablando con la voz de su creador.');
    } catch (err) {
      cloneNote('No se pudo crear la voz: ' + (err && err.message ? err.message : 'error de red'), 'error');
      $('#clone-status').textContent = 'sin voz';
    } finally {
      state.cloneBusy = false;
      cloneReady();
      renderClone();
    }
  }

  /* ---------- Cámara ---------- */

  async function toggleCamera() {
    const video = $('#camera');
    const status = $('#cam-status');
    if (state.camera.active) {
      stopCamera();
      status.className = 'hint small';
      status.textContent = 'Cámara apagada. El vídeo se queda en tu navegador; solo sale si pulsas Analizar imagen.';
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      status.className = 'hint small error';
      status.textContent = 'Este navegador no expone cámara (getUserMedia). Necesita HTTPS.';
      return;
    }
    status.className = 'hint small';
    status.textContent = 'Pidiendo permiso de cámara…';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false });
      state.camera = { stream, active: true };
      video.srcObject = stream;
      video.hidden = false;
      await video.play().catch(() => {});
      $('#glenis-face').hidden = true;
      $('#cam-toggle').textContent = 'Apagar cámara';
      $('#m-cam').setAttribute('aria-pressed', 'true');
      $('#cam-shot').disabled = false;
      status.className = 'hint small ok';
      status.textContent = 'Cámara encendida solo en tu navegador. Nada se envía hasta que pulses Analizar imagen.';
    } catch (err) {
      const reason = err && err.name === 'NotAllowedError'
        ? 'Permiso de cámara denegado: actívalo en el candado de la barra de direcciones.'
        : err && err.name === 'NotFoundError'
          ? 'No se encontró ninguna cámara conectada.'
          : 'No se pudo abrir la cámara (' + (err && err.name ? err.name : 'error') + ').';
      status.className = 'hint small error';
      status.textContent = reason;
    }
  }

  function stopCamera() {
    if (state.camera.stream) {
      state.camera.stream.getTracks().forEach((track) => track.stop());
    }
    state.camera = { stream: null, active: false };
    const video = $('#camera');
    video.srcObject = null;
    video.hidden = true;
    $('#glenis-face').hidden = false;
    $('#cam-toggle').textContent = 'Encender cámara';
    $('#m-cam').setAttribute('aria-pressed', 'false');
    $('#cam-shot').disabled = true;
  }

  function captureFrame() {
    const video = $('#camera');
    if (!state.camera.active || !video.videoWidth) return null;
    const canvas = $('#snapshot');
    const maxWidth = 640;
    const scale = Math.min(1, maxWidth / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  }

  function visionModels() {
    const provider = state.providers.find((item) => item.baseUrl === state.provider.baseUrl);
    return (provider && provider.vision) || [];
  }

  async function analyzeFrame() {
    const image = captureFrame();
    const status = $('#cam-status');
    if (!image) {
      status.className = 'hint small error';
      status.textContent = 'La cámara no está entregando imagen todavía. Espera un segundo y reintenta.';
      return;
    }
    if (!isCustom()) {
      status.className = 'hint small error';
      status.textContent = 'El motor público no acepta imágenes (responde 400). En Motores elige Groq con '
        + 'llama-4-scout, OpenRouter con qwen2.5-vl o Gemini Flash, pega tu clave y vuelve a intentar.';
      return;
    }
    const models = visionModels();
    if (models.length && !models.includes(state.provider.model)) {
      const previous = state.provider.model;
      state.provider.model = models[0];
      store(STORE.provider, JSON.stringify(state.provider));
      $('#model').value = models[0];
      status.className = 'hint small';
      status.textContent = `Cambiado a ${models[0]} para esta foto: ${previous} no acepta imágenes.`;
    }
    state.snapshot = image;
    const prompt = $('#live-prompt').value.trim() || 'Describe lo que ves en la imagen.';
    status.className = 'hint small ok';
    status.textContent = `Fotograma de ${Math.round(image.length / 1024)} KB enviado con el mensaje.`;
    sendPrompt(null, prompt, image);
  }

  /* ---------- Proveedores ---------- */

  async function loadProviders() {
    const res = await fetch('/api/providers', { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('No se pudo leer el catálogo de motores.');
    const data = await res.json();
    state.providers = Array.isArray(data.providers) ? data.providers : [];
    renderProviders();
    return state.providers;
  }

  function renderProviders() {
    const grid = $('#provider-grid');
    grid.innerHTML = '';
    state.providers.forEach((provider) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'provider-btn';
      button.dataset.provider = provider.id;
      const tag = PROVIDER_TAGS[provider.id] || (provider.keyHint ? provider.keyHint.replace(/\.\.\.$/, '') : 'clave');
      button.setAttribute('aria-pressed', String(state.provider.baseUrl === provider.baseUrl));
      button.innerHTML = '<span>' + provider.label + '</span><small>' + tag + '</small>';
      button.addEventListener('click', () => applyProvider(provider));
      grid.appendChild(button);
    });
    $('#provider-count').textContent = state.providers.length + ' motores';
    const active = state.providers.find((provider) => provider.baseUrl === state.provider.baseUrl);
    if (active) state.activeProvider = active;
  }

  function applyProvider(provider) {
    state.activeProvider = provider;
    $('#endpoint').value = provider.baseUrl;
    const modelSelect = $('#model');
    modelSelect.innerHTML = '';
    (provider.models || []).forEach((model) => {
      const option = document.createElement('option');
      option.value = model;
      option.textContent = model;
      modelSelect.appendChild(option);
    });
    if (state.provider.model && (provider.models || []).includes(state.provider.model)) {
      modelSelect.value = state.provider.model;
    }
    $('#apikey').placeholder = provider.keyHint || 'clave…';
    document.querySelectorAll('.provider-btn').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.provider === provider.id));
    });
    const feedback = $('#provider-feedback');
    feedback.className = 'hint';
    const vision = (provider.vision && provider.vision.length)
      ? ` Visión: ${provider.vision[0]}.`
      : ' Este motor no acepta imágenes.';
    const base = provider.free
      ? `${provider.label}: ${provider.free}. Pega tu clave y pulsa Guardar y probar.`
      : `${provider.label}. Pega tu clave y pulsa Guardar y probar.`;
    feedback.textContent = base + vision;
  }

  function saveProvider(event) {
    event.preventDefault();
    state.provider = {
      baseUrl: $('#endpoint').value.trim().replace(/\/+$/, ''),
      model: $('#model').value.trim(),
      apiKey: $('#apikey').value.trim(),
    };
    store(STORE.provider, JSON.stringify(state.provider));
    updateEngineBadge();
    testProvider();
  }

  function providerHeaders() {
    const provider = state.provider;
    if (!provider.baseUrl || !provider.apiKey) return {};
    const headers = { 'x-glenis-base': provider.baseUrl, 'x-glenis-key': provider.apiKey };
    if (provider.model) headers['x-glenis-model'] = provider.model;
    return headers;
  }

  const isCustom = () => Boolean(state.provider.baseUrl && state.provider.apiKey);

  async function testProvider() {
    const feedback = $('#provider-feedback');
    feedback.className = 'hint';
    feedback.textContent = 'Probando conexión real…';
    const startedAt = performance.now();
    try {
      const res = await fetch('/api/check', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, providerHeaders()),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Error ' + res.status);
      const ms = Math.round(performance.now() - startedAt);
      feedback.className = 'hint ok';
      feedback.textContent = `Conectado a ${data.provider || 'motor'} · modelo ${data.model || '—'} · ${ms} ms` +
        (data.sample ? ` · «${String(data.sample).slice(0, 60)}»` : '');
      $('#latency-badge').textContent = `Conexión · ${ms} ms`;
    } catch (err) {
      feedback.className = 'hint error';
      feedback.textContent = String(err.message || err) + ' · se mantiene el motor público sin clave.';
    }
  }

  function clearKey() {
    state.provider = { baseUrl: '', model: '', apiKey: '' };
    store(STORE.provider, JSON.stringify(state.provider));
    store(STORE.provider, JSON.stringify(state.provider));
    $('#apikey').value = '';
    $('#provider-feedback').className = 'hint';
    $('#provider-feedback').textContent = 'Clave borrada: se usará el proveedor público sin clave.';
    document.querySelectorAll('.provider-btn').forEach((button) => button.setAttribute('aria-pressed', 'false'));
    updateEngineBadge();
  }

  function updateEngineBadge() {
    const badge = $('#engine-badge');
    if (isCustom()) {
      badge.textContent = (state.provider.model || 'motor propio') ;
      return;
    }
    badge.textContent = 'Motor público sin clave';
  }

  /* ---------- Prueba en vivo ---------- */

  async function askModel(prompt, image) {
    if (image && !isCustom()) {
      // El proveedor público limita por IP y trata distinto a los clientes que no
      // son navegador: con imagen se llama desde el navegador, igual que el texto.
      const cfgRes = await fetch('/api/config?mode=asistente', { headers: { Accept: 'application/json' } });
      if (!cfgRes.ok) throw new Error('No hay configuración del proveedor público.');
      const cfg = await cfgRes.json();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 45000);
      const res = await fetch(cfg.provider.baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: cfg.provider.model,
          temperature: 0.4,
          stream: false,
          messages: [
            { role: 'system', content: cfg.systemPrompt },
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: image } },
              ],
            },
          ],
        }),
      });
      clearTimeout(timer);
      if (!res.ok) {
        throw new Error(
          res.status === 429
            ? 'El motor público limita las imágenes: espera un momento o usa tu clave en Motores.'
            : 'El motor respondió ' + res.status + ' a la imagen. Puede no aceptar visión.',
        );
      }
      const data = await res.json();
      const text = String((data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '');
      if (!text) throw new Error('El motor devolvió una respuesta vacía a la imagen.');
      return { text, model: cfg.provider.model };
    }

    if (isCustom()) {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, providerHeaders()),
        body: JSON.stringify({
          sessionId: state.sessionId,
          message: prompt,
          mode: 'asistente',
          stream: false,
          image: image || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'El servidor devolvió ' + res.status + '.');
      return { text: String(data.reply || ''), model: state.provider.model };
    }

    const cfgRes = await fetch('/api/config?mode=asistente', { headers: { Accept: 'application/json' } });
    if (!cfgRes.ok) throw new Error('No hay configuración del proveedor público.');
    const cfg = await cfgRes.json();

    const payload = {
      model: cfg.provider.model,
      temperature: 0.6,
      stream: false,
      messages: [
        { role: 'system', content: cfg.systemPrompt },
        { role: 'user', content: prompt },
      ],
    };

    let lastStatus = 0;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetch(cfg.provider.baseUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        lastStatus = res.status;
        if (res.ok) {
          const data = await res.json();
          const text = String(
            (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '',
          );
          if (text) return { text, model: cfg.provider.model };
        }
      } catch {
        lastStatus = lastStatus || 0;
      }
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 1200));
    }

    // Último recurso: el servidor, que habla con el proveedor desde su propia IP.
    const viaServer = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: state.sessionId, message: prompt, mode: 'asistente', stream: false }),
    });
    if (viaServer.ok) {
      const data = await viaServer.json().catch(() => ({}));
      const text = String(data.reply || '');
      if (text) return { text, model: (data.model || 'servidor') + ' · vía servidor' };
    }
    const detail = (await viaServer.json().catch(() => ({}))).error || '';
    throw new Error(
      'No pude responder: el motor público falló'
      + (lastStatus ? ' (' + lastStatus + ')' : '')
      + (detail ? '. ' + detail : '.')
      + ' Usa tu clave en Motores para no depender de él.',
    );
  }

  async function sendPrompt(event, overrideText, image) {
    if (event) event.preventDefault();
    const text = (overrideText || $('#live-prompt').value).trim();
    if (!text) return;
    const withImage = Boolean(image);
    const emotion = currentEmotion();
    const output = $('#live-output');
    output.className = 'output';
    output.textContent = `Pensando (${isCustom() ? 'tu motor' : 'motor público'}, tono ${emotion.name.toLowerCase()})` +
      (withImage ? ' con tu imagen…' : '…');
    $('#latency-badge').textContent = 'Midiendo…';

    const startedAt = performance.now();
    try {
      const answer = await askModel(
        `Mantén un tono ${emotion.tone} en la respuesta, sin decirlo. Pregunta del usuario: ${text}`,
        image,
      );
      const ms = Math.round(performance.now() - startedAt);
      state.lastAnswer = answer.text;
      output.textContent = answer.text + `\n\n— ${answer.model || 'motor'} · ${ms} ms`;
      $('#latency-badge').textContent = `Respuesta · ${ms} ms`;
      speak(answer.text, { thenListen: true });
    } catch (err) {
      const ms = Math.round(performance.now() - startedAt);
      output.className = 'output error';
      output.textContent = String(err.message || err);
      $('#latency-badge').textContent = `Error · ${ms} ms`;
    }
  }

  /* ---------- Rutas y telemetría ---------- */

  function renderRoutes() {
    const list = $('#routes-list');
    list.innerHTML = '';
    ROUTES.forEach((route) => {
      const item = document.createElement('li');
      const verb = document.createElement('span');
      verb.className = 'verb';
      verb.textContent = route.verb;
      const code = document.createElement('code');
      code.textContent = route.path;
      const desc = document.createElement('span');
      desc.className = 'desc';
      desc.textContent = route.desc;
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.textContent = 'copiar';
      copy.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(route.path);
          copy.textContent = 'copiado';
          setTimeout(() => { copy.textContent = 'copiar'; }, 1200);
        } catch {
          copy.textContent = 'sin permiso';
        }
      });
      item.append(verb, code, desc, copy);
      list.appendChild(item);
    });
  }

  async function refreshStatus() {
    try {
      const res = await fetch('/api/status', { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('status');
      const data = await res.json();
      $('#t-state').textContent = data.status === 'operational' ? 'Operativo' : String(data.status);
      $('#t-sessions').textContent = String(data.sessions ?? 0);
      const seconds = Number(data.uptimeSeconds || 0);
      const minutes = Math.floor(seconds / 60);
      $('#t-uptime').textContent = minutes < 60
        ? minutes + ' min'
        : Math.floor(minutes / 60) + ' h ' + (minutes % 60) + ' min';
      const provider = data.provider || {};
      if (!isCustom()) {
        $('#engine-badge').textContent = provider.label ? provider.label : 'Motor público sin clave';
      }
    } catch {
      $('#t-state').textContent = 'sin datos';
    }
  }

  /* ---------- Arranque ---------- */

  function bind() {
    renderChips();
    drawFace(currentEmotion());
    renderVoice();
    renderRoutes();

    $('#voice-toggle').addEventListener('click', () => {
      state.tts = !state.tts;
      store('glenis.tts', state.tts ? '1' : '0');
      renderVoice();
      $('#m-spk').setAttribute('aria-pressed', String(state.tts));
      if (state.tts) speak('Voz activada. Puedes pedirme lo que necesites.');
      else voz.stopSpeaking();
    });

    $('#mic-btn').addEventListener('click', toggleMic);
    $('#m-mic').addEventListener('click', toggleMic);
    $('#m-cam').addEventListener('click', () => {
      toggleCamera();
      $('#m-cam').setAttribute('aria-pressed', String(state.camera.active));
    });
    $('#m-spk').addEventListener('click', () => {
      $('#voice-toggle').click();
      $('#m-spk').setAttribute('aria-pressed', String(state.tts));
    });
    $('#voice-sample-btn').addEventListener('click', playSample);
    $('#voice-clear').addEventListener('click', clearSample);
    $('#voice-pick').addEventListener('click', () => $('#voice-file').click());
    const cloneKey = $('#clone-key');
    cloneKey.value = store(CLONE_KEY) || '';
    state.cloneVoiceId = store(CLONE_ID) || null;
    state.useClone = store(CLONE_USE) === '1';
    cloneKey.addEventListener('change', () => {
      store(CLONE_KEY, cloneKey.value.trim());
      cloneNote(cloneKey.value.trim() ? 'Clave guardada en este navegador.' : 'Clave borrada.');
    });
    const naturalKey = $('#natural-key');
    const naturalVoice = $('#natural-voice');
    naturalKey.value = store(NATURAL_KEY) || '';
    naturalVoice.value = store(NATURAL_VOICE) || 'Kore';
    state.useGemini = store(NATURAL_USE) === '1';
    $('#natural-use').checked = state.useGemini;
    naturalKey.addEventListener('change', () => {
      store(NATURAL_KEY, naturalKey.value.trim());
      naturalNote(naturalKey.value.trim() ? 'Clave de Gemini guardada en este navegador.' : 'Clave borrada.');
    });
    naturalVoice.addEventListener('change', () => {
      store(NATURAL_VOICE, naturalVoice.value);
      naturalNote('Voz ' + naturalVoice.value + ' seleccionada.');
    });
    $('#natural-use').addEventListener('change', (event) => {
      const on = event.target.checked;
      if (on && !(store(NATURAL_KEY) || '').trim()) {
        event.target.checked = false;
        naturalNote('Pega primero tu API key de Gemini.', 'error');
        return;
      }
      state.useGemini = on;
      store(NATURAL_USE, on ? '1' : '0');
      if (!on) stopNatural();
      naturalNote(on ? 'Glenis leerá con la voz natural de Gemini.' : 'Glenis leerá con la voz del sistema.');
    });
    $('#natural-btn').addEventListener('click', () => {
      const key = ($('#natural-key').value || '').trim();
      if (!key) {
        naturalNote('Pega primero tu API key de Gemini.', 'error');
        return;
      }
      store(NATURAL_KEY, key);
      naturalNote('Generando la muestra con Gemini…');
      const keep = state.useGemini;
      state.useGemini = true;
      speakNatural('Hola, soy Glenis IA. Así suena mi voz natural.').finally(() => {
        state.useGemini = keep;
      });
    });

    $('#clone-btn').addEventListener('click', cloneMyVoice);
    $('#clone-use').addEventListener('change', (event) => {
      state.useClone = event.target.checked;
      store(CLONE_USE, state.useClone ? '1' : '0');
      if (!state.useClone) stopCloned();
      cloneNote(state.useClone ? 'Glenis leerá con tu voz clonada.' : 'Glenis leerá con la voz del sistema.');
    });
    renderClone();
    $('#voice-file').addEventListener('change', (event) => {
      const file = event.target.files && event.target.files[0];
      assignSample(file);
      event.target.value = '';
    });

    const bar = document.querySelector('.voice-bar');
    if (bar) {
      ['dragenter', 'dragover'].forEach((type) => bar.addEventListener(type, (event) => {
        event.preventDefault();
        bar.classList.add('drop');
      }));
      ['dragleave', 'drop'].forEach((type) => bar.addEventListener(type, (event) => {
        event.preventDefault();
        bar.classList.remove('drop');
      }));
      bar.addEventListener('drop', (event) => {
        const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
        assignSample(file);
      });
    }
    $('#cam-toggle').addEventListener('click', toggleCamera);
    $('#cam-shot').addEventListener('click', analyzeFrame);
    $('#hands-free').addEventListener('change', (event) => {
      state.handsFree = event.target.checked;
      store('glenis.handsfree', state.handsFree ? '1' : '0');
      speechStatus(state.handsFree
        ? 'Manos libres activo: tras cada respuesta volverá a escuchar.'
        : 'Manos libres desactivado.');
    });

    $('#theme-btn').addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      document.documentElement.dataset.theme = next;
      store(STORE.theme, next);
    });

    $('#provider-form').addEventListener('submit', saveProvider);
    $('#clear-key').addEventListener('click', clearKey);
    $('#live-form').addEventListener('submit', (event) => sendPrompt(event));
    $('#speak-answer').addEventListener('click', () => speak(state.lastAnswer || $('#live-output').textContent));
    $('#copy-answer').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(state.lastAnswer || '');
        $('#copy-answer').textContent = 'Copiado';
        setTimeout(() => { $('#copy-answer').textContent = 'Copiar respuesta'; }, 1200);
      } catch {
        $('#copy-answer').textContent = 'Sin permiso';
      }
    });
  }

  async function start() {
    load();
    bind();
    $('#hands-free').checked = state.handsFree;
    loadSample().then(() => {
      renderSample();
      if (/[?&]voicecheck=1/.test(location.search)) runVoiceCheck();
    });
    $('#m-spk').setAttribute('aria-pressed', String(state.tts));
    if (state.provider.baseUrl) {
      $('#endpoint').value = state.provider.baseUrl;
      $('#apikey').value = state.provider.apiKey || '';
    }
    try {
      await loadProviders();
      const saved = state.providers.find((provider) => provider.baseUrl === state.provider.baseUrl);
      const fallback = saved || state.providers.find((provider) => provider.id === 'publico') || state.providers[0];
      if (fallback) applyProvider(fallback);
      if (state.provider.baseUrl && state.provider.model) $('#model').value = state.provider.model;
    } catch (err) {
      $('#provider-feedback').className = 'hint error';
      $('#provider-feedback').textContent = String(err.message || err);
    }
    updateEngineBadge();
    refreshStatus();
    setInterval(refreshStatus, 30000);
  }

  start();
})();
