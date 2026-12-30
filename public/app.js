(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const chatEl = $('#chat');
  const welcomeEl = $('#welcome');
  const formEl = $('#composer');
  const inputEl = $('#input');
  const sendBtn = $('#btn-send');
  const micBtn = $('#btn-mic');
  const ttsBtn = $('#btn-tts');
  const statusPill = $('#status-pill');
  const statusText = $('#status-text');
  const metaModel = $('#meta-model');
  const metaLatency = $('#meta-latency');

  const STORE = { session: 'glenis.session', messages: 'glenis.messages', mode: 'glenis.mode', tts: 'glenis.tts', provider: 'glenis.provider' };

  const state = {
    sessionId: null,
    mode: 'asistente',
    messages: [],
    busy: false,
    controller: null,
    tts: false,
    status: null,
    provider: { baseUrl: '', model: '', apiKey: '' },
  };

  function providerHeaders() {
    const p = state.provider || {};
    if (!p.baseUrl || !p.apiKey) return {};
    const headers = { 'x-glenis-base': p.baseUrl, 'x-glenis-key': p.apiKey };
    if (p.model) headers['x-glenis-model'] = p.model;
    return headers;
  }

  function isCustomProvider() {
    return Boolean(state.provider && state.provider.baseUrl && state.provider.apiKey);
  }

  function uuid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return 'sess-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function loadState() {
    try {
      state.sessionId = localStorage.getItem(STORE.session);
      state.messages = JSON.parse(localStorage.getItem(STORE.messages) || '[]');
      state.mode = localStorage.getItem(STORE.mode) || 'asistente';
      state.tts = localStorage.getItem(STORE.tts) === '1';
      const savedProvider = JSON.parse(localStorage.getItem(STORE.provider) || 'null');
      if (savedProvider && typeof savedProvider === 'object') {
        state.provider = {
          baseUrl: String(savedProvider.baseUrl || ''),
          model: String(savedProvider.model || ''),
          apiKey: String(savedProvider.apiKey || ''),
        };
      }
    } catch {
      state.messages = [];
    }
    if (!state.sessionId || !/^[A-Za-z0-9_-]{8,64}$/.test(state.sessionId)) {
      state.sessionId = uuid();
      state.messages = [];
    }
    if (!Array.isArray(state.messages)) state.messages = [];
    localStorage.setItem(STORE.session, state.sessionId);
  }

  function persist() {
    try {
      localStorage.setItem(STORE.messages, JSON.stringify(state.messages.slice(-80)));
      localStorage.setItem(STORE.mode, state.mode);
      localStorage.setItem(STORE.tts, state.tts ? '1' : '0');
    } catch {
      /* almacenamiento lleno o bloqueado: se ignora */
    }
  }

  /* ---------- Markdown seguro ---------- */

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ESCAPES[c]);

  function renderCodeBlock(block) {
    const lang = escapeHtml(block.lang || 'texto');
    return (
      '<div class="code-block"><div class="code-head"><span>' + lang + '</span>' +
      '<button class="copy" type="button">Copiar</button></div>' +
      '<pre><code>' + escapeHtml(block.code) + '</code></pre></div>'
    );
  }

  function renderMarkdown(source) {
    const blocks = [];
    let text = String(source).replace(/```([\w+#.-]*)[ \t]*\r?\n?([\s\S]*?)```/g, (_m, lang, code) => {
      blocks.push({ lang, code: code.replace(/\s+$/, '') });
      return '\u0000B' + (blocks.length - 1) + '\u0000';
    });

    text = escapeHtml(text);
    text = text.replace(/`([^`\n]+)`/g, '<code class="inline">$1</code>');
    text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    text = text.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    text = text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

    const lines = text.split('\n');
    const out = [];
    let list = null;
    let para = [];
    let quote = [];

    const flushPara = () => {
      if (para.length) {
        out.push('<p>' + para.join('<br>') + '</p>');
        para = [];
      }
    };
    const flushList = () => {
      if (list) {
        out.push('</' + list + '>');
        list = null;
      }
    };
    const flushQuote = () => {
      if (quote.length) {
        out.push('<blockquote>' + quote.join('<br>') + '</blockquote>');
        quote = [];
      }
    };
    const flushAll = () => { flushPara(); flushList(); flushQuote(); };

    for (const rawLine of lines) {
      const line = rawLine.replace(/\s+$/, '');
      const trimmed = line.trim();

      if (!trimmed) { flushAll(); continue; }

      const placeholder = trimmed.match(/^\u0000B(\d+)\u0000$/);
      if (placeholder) {
        flushAll();
        out.push(renderCodeBlock(blocks[Number(placeholder[1])]));
        continue;
      }

      const heading = trimmed.match(/^(#{1,4})\s+(.*)$/);
      if (heading) {
        flushAll();
        const level = heading[1].length;
        out.push('<h' + level + '>' + heading[2] + '</h' + level + '>');
        continue;
      }

      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { flushAll(); out.push('<hr>'); continue; }

      if (trimmed.startsWith('>')) {
        flushPara(); flushList();
        quote.push(trimmed.replace(/^>\s?/, ''));
        continue;
      }
      flushQuote();

      const bullet = trimmed.match(/^[-*+]\s+(.*)$/);
      if (bullet) {
        flushPara();
        if (list !== 'ul') { flushList(); out.push('<ul>'); list = 'ul'; }
        out.push('<li>' + bullet[1] + '</li>');
        continue;
      }

      const numbered = trimmed.match(/^\d+[.)]\s+(.*)$/);
      if (numbered) {
        flushPara();
        if (list !== 'ol') { flushList(); out.push('<ol>'); list = 'ol'; }
        out.push('<li>' + numbered[1] + '</li>');
        continue;
      }

      flushList();
      para.push(trimmed);
    }
    flushAll();
    return out.join('');
  }

  /* ---------- Render ---------- */

  function scrollToBottom() {
    chatEl.scrollTop = chatEl.scrollHeight;
  }

  function createMessageEl(role, content) {
    const wrap = document.createElement('div');
    wrap.className = 'msg ' + role;

    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.textContent = role === 'user' ? 'TÚ' : 'G';
    avatar.setAttribute('aria-hidden', 'true');

    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    if (role === 'assistant') bubble.innerHTML = renderMarkdown(content || '');
    else bubble.textContent = content || '';

    wrap.append(avatar, bubble);
    chatEl.appendChild(wrap);
    return { wrap, bubble };
  }

  function renderConversation() {
    chatEl.innerHTML = '';
    for (const msg of state.messages) createMessageEl(msg.role, msg.content);
    welcomeEl.style.display = state.messages.length ? 'none' : 'block';
    scrollToBottom();
  }

  function setBusy(busy) {
    state.busy = busy;
    sendBtn.classList.toggle('stop', busy);
    sendBtn.setAttribute('aria-label', busy ? 'Detener generación' : 'Enviar mensaje');
    sendBtn.title = busy ? 'Detener' : 'Enviar';
    sendBtn.innerHTML = busy
      ? '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>'
      : '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12.6 2-12.6 2Z" fill="currentColor"/></svg>';
  }

  function autoGrow() {
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(inputEl.scrollHeight, 180) + 'px';
  }

  /* ---------- Voz ---------- */

  let voiceAudio = null;

  function stopVoiceAudio() {
    if (!voiceAudio) return;
    try {
      voiceAudio.pause();
    } catch {
      /* ya terminó */
    }
    voiceAudio = null;
  }

  function speakWithSystem(clean) {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean.slice(0, 4000));
    utterance.lang = 'es-ES';
    utterance.rate = 1.02;
    window.speechSynthesis.speak(utterance);
  }

  // La tarjeta de voz de la consola manda aquí también: misma voz clonada o la
  // voz natural de Gemini, y la del sistema como último recurso.
  async function speak(text) {
    if (!state.tts) return;
    const clean = String(text).replace(/```[\s\S]*?```/g, ' bloque de código ').replace(/[*_#>`]/g, '');
    if (!clean.trim()) return;

    const cloneOn = localStorage.getItem('glenis.usarclone') === '1';
    const cloneId = localStorage.getItem('glenis.voiceid') || '';
    const cloneKey = (localStorage.getItem('glenis.key.elevenlabs') || '').trim();
    const geminiOn = localStorage.getItem('glenis.usegemini') === '1';
    const geminiKey = (localStorage.getItem('glenis.key.gemini') || '').trim();
    const natural = geminiOn && geminiKey
      ? { engine: 'gemini', voice: localStorage.getItem('glenis.voice.gemini') || 'Kore', key: geminiKey }
      : null;
    const cloned = cloneOn && cloneId && cloneKey
      ? { engine: 'elevenlabs', voiceId: cloneId, modelId: 'eleven_multilingual_v2', key: cloneKey }
      : null;
    const chosen = cloned || natural;
    if (!chosen) {
      speakWithSystem(clean);
      return;
    }

    stopVoiceAudio();
    window.speechSynthesis.cancel();
    try {
      const body = chosen.engine === 'gemini'
        ? { engine: 'gemini', voice: chosen.voice, text: clean }
        : { engine: 'elevenlabs', text: clean, voiceId: chosen.voiceId, modelId: chosen.modelId };
      const res = await fetch('/api/voice/tts', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-voice-key': chosen.key },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        speakWithSystem(clean);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      voiceAudio = audio;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        voiceAudio = null;
      };
      await audio.play();
    } catch {
      speakWithSystem(clean);
    }
  }

  let recognition = null;
  function chatNotice(message) {
    const list = $('#messages');
    if (!list) return;
    const notice = document.createElement('div');
    notice.className = 'msg assistant error';
    notice.innerHTML = `<div class="bubble error">${escapeHtml(message)}</div>`;
    list.appendChild(notice);
    scrollToBottom();
    setTimeout(() => notice.remove(), 9000);
  }

  async function dictateWithRecording() {
    const voz = window.GlenisVoz;
    if (!voz || !voz.canRecord()) {
      chatNotice('Este navegador no puede grabar audio. Usa Chrome o escribe el mensaje.');
      return;
    }
    micBtn.classList.add('recording');
    micBtn.title = 'Grabando… pulsa otra vez para transcribir';
    const started = await voz.startRecording({
      maxMs: 20000,
      onLevel: (level) => {
        micBtn.title = `Grabando… ${Math.round(level * 100)}%`;
      },
      onError: (message) => {
        micBtn.classList.remove('recording');
        micBtn.title = 'Dictar por voz';
        chatNotice(message);
      },
      onStop: async (blob) => {
        micBtn.classList.remove('recording');
        micBtn.title = 'Dictar por voz';
        if (!blob || !blob.size) {
          chatNotice('La grabación salió vacía: revisa el micrófono del sistema.');
          return;
        }
        micBtn.classList.add('transcribing');
        micBtn.title = 'Pasando tu voz a texto…';
        const geminiKey = (localStorage.getItem('glenis.key.gemini') || '').trim();
        try {
          let text = '';
          if (geminiKey && voz.transcribeNatural) {
            text = await voz.transcribeNatural(blob, { key: geminiKey, lang: 'es' });
          } else {
            text = await voz.transcribe(blob, { headers: providerHeaders(), lang: 'es' });
          }
          inputEl.value = text;
          autoGrow();
          if (text.trim()) {
            inputEl.value = '';
            autoGrow();
            sendMessage(text);
          } else {
            inputEl.focus();
          }
        } catch (err) {
          const hint = err.code === 'NO_KEY' || err.code === 'STT_PROVIDER'
            ? ' Pega tu clave gratuita de Gemini en la consola («Voz natural») o usa un proveedor con Whisper.'
            : '';
          chatNotice(err.message + hint);
        } finally {
          micBtn.classList.remove('transcribing');
        }
      },
    });
    if (!started) micBtn.classList.remove('recording');
  }

  function setupSpeechRecognition() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      // Sin dictado nativo (iPhone) el botón sigue vivo: graba y transcribe.
      micBtn.title = 'Hablar: graba y pasa tu voz a texto';
      return;
    }
    recognition = new SR();
    recognition.lang = 'es-ES';
    recognition.interimResults = true;
    recognition.continuous = false;

    recognition.onstart = () => micBtn.classList.add('recording');
    recognition.onend = () => micBtn.classList.remove('recording');
    recognition.onerror = () => micBtn.classList.remove('recording');
    recognition.onresult = (event) => {
      let transcript = '';
      let isFinal = false;
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        transcript += event.results[i][0].transcript;
        if (event.results[i].isFinal) isFinal = true;
      }
      inputEl.value = transcript.trim();
      autoGrow();
      if (isFinal && transcript.trim()) {
        const text = transcript.trim();
        inputEl.value = '';
        autoGrow();
        sendMessage(text);
      }
    };
  }

  /* ---------- Auto-desarrollo ---------- */

  function researchPrompt(topic) {
    return `Investiga y sintetiza este tema para tu propia base de conocimiento: "${topic}".

Devuelve Markdown breve y concreto con este formato:
## Resumen
Tres frases.
## Puntos clave
De 5 a 8 viñetas.
## Riesgos y límites
De 2 a 4 viñetas.
## Qué falta por comprobar
De 2 a 4 viñetas.

No inventes cifras, fechas, nombres ni fuentes. Si algo no lo sabes, escribe "no verificado".`;
  }

  function currentModelLabel() {
    const provider = (state.status && state.status.provider) || {};
    return String(state.provider.model || provider.model || '');
  }

  async function askText(prompt) {
    if (isCustomProvider()) {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, providerHeaders()),
        body: JSON.stringify({ sessionId: state.sessionId, message: prompt, mode: 'preciso', stream: false }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'El servidor devolvió ' + res.status + '.');
      }
      const data = await res.json();
      return String(data.reply || '');
    }

    const cfgRes = await fetch('/api/config?mode=preciso', { headers: { Accept: 'application/json' } });
    if (!cfgRes.ok) throw new Error('No hay configuración del proveedor.');
    const cfg = await cfgRes.json();

    const res = await fetch(cfg.provider.baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: cfg.provider.model,
        temperature: 0.2,
        stream: false,
        messages: [
          { role: 'system', content: cfg.systemPrompt },
          { role: 'user', content: prompt },
        ],
      }),
    });
    if (!res.ok) throw new Error('El proveedor respondió ' + res.status + '.');
    const data = await res.json();
    const message = data && data.choices && data.choices[0] && data.choices[0].message;
    return String((message && message.content) || '');
  }

  function renderKnowledge(summary, entries) {
    const grid = $('#learn-collections');
    grid.innerHTML = '';
    for (const item of summary.collections) {
      const card = document.createElement('div');
      card.className = 'db-card';
      card.innerHTML =
        '<b>' + escapeHtml(item.name) + '</b>' +
        '<span>' + item.count + '</span>' +
        '<small>' + (item.count === 1 ? 'registro' : 'registros') + '</small>';
      grid.appendChild(card);
    }

    const list = $('#learn-entries');
    list.innerHTML = '';
    if (!entries.length) {
      const empty = document.createElement('li');
      empty.className = 'entry-empty';
      empty.textContent = 'Todavía no hay registros. Investiga un tema para crear el primero.';
      list.appendChild(empty);
      return;
    }

    for (const entry of entries) {
      const item = document.createElement('li');
      item.className = 'entry';
      const when = new Date(entry.createdAt).toLocaleString('es-ES');
      item.innerHTML =
        '<details>' +
        '<summary><span>' + escapeHtml(entry.topic) + '</span>' +
        '<span class="entry-time">' + escapeHtml(when) + '</span></summary>' +
        '<div class="entry-body"></div>' +
        '<div class="entry-actions"><button class="entry-delete" type="button" data-id="' +
        escapeHtml(entry.id) + '">Borrar</button></div>' +
        '</details>';
      item.querySelector('.entry-body').innerHTML = renderMarkdown(entry.content || '');
      list.appendChild(item);
    }
  }

  async function refreshKnowledge() {
    const summaryRes = await fetch('/api/knowledge', { headers: { Accept: 'application/json' } });
    if (!summaryRes.ok) throw new Error('No se pudo leer la base de datos.');
    const summary = await summaryRes.json();

    const entriesRes = await fetch('/api/knowledge/entries?limit=10', { headers: { Accept: 'application/json' } });
    const entries = entriesRes.ok ? (await entriesRes.json()).entries || [] : [];

    renderKnowledge(summary, entries);
    return summary;
  }

  async function openLearn() {
    $('#learn').hidden = false;
    const status = $('#learn-status');
    status.className = 'modal-hint';
    status.textContent = '';
    try {
      const summary = await refreshKnowledge();
      status.textContent = summary.total + ' registros en la base propia.';
    } catch (err) {
      status.className = 'modal-hint bad';
      status.textContent = err.message;
    }
    $('#learn-topic').focus();
  }

  function closeLearn() {
    $('#learn').hidden = true;
  }

  async function runResearch(event) {
    event.preventDefault();
    const topic = $('#learn-topic').value.trim();
    const status = $('#learn-status');
    const button = $('#learn-submit');

    if (topic.length < 3) {
      status.className = 'modal-hint bad';
      status.textContent = 'Escribe un tema de al menos 3 caracteres.';
      return;
    }

    button.disabled = true;
    status.className = 'modal-hint';
    status.textContent = 'Investigando con el modelo…';

    try {
      const content = await askText(researchPrompt(topic));
      if (!content.trim()) throw new Error('El modelo devolvió una respuesta vacía.');

      const res = await fetch('/api/knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic, content, model: currentModelLabel() }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'No se pudo guardar en la base.');
      }

      $('#learn-topic').value = '';
      status.className = 'modal-hint ok';
      status.textContent = 'Guardado en GlenisDB.';
      await refreshKnowledge();
    } catch (err) {
      status.className = 'modal-hint bad';
      status.textContent = 'No se pudo completar: ' + err.message;
    } finally {
      button.disabled = false;
    }
  }

  async function deleteEntry(id) {
    const res = await fetch('/api/knowledge/' + encodeURIComponent(id), { method: 'DELETE' });
    if (!res.ok) throw new Error('No se pudo borrar el registro.');
    await refreshKnowledge();
  }

  /* ---------- Constelación orbital ---------- */

  const orbitRefresh = { id: null };

  function orbitStatus(text, kind) {
    const el = $('#orbit-status');
    el.className = 'modal-hint' + (kind ? ' ' + kind : '');
    el.textContent = text;
  }

  function renderOrbit(data) {
    const grid = $('#orbit-grid');
    grid.innerHTML = '';

    if (!data.satellites.length) {
      grid.innerHTML = '<p class="entry-empty">Sin satélites en la constelación. Despliega el primero.</p>';
    } else {
      for (const sat of data.satellites) {
        const card = document.createElement('div');
        card.className = 'db-card sat-card';
        card.innerHTML =
          '<b>' + escapeHtml(sat.name) + ' <span class="badge">SIMULACIÓN</span></b>' +
          '<div class="sat-line">' +
          sat.current.altitudeKm + ' km · ' + sat.current.speedKmS + ' km/s<br />' +
          'periodo ' + sat.periodMin + ' min · ' + sat.inclinationDeg + '°<br />' +
          'lat ' + sat.current.lat + ' · lon ' + sat.current.lon + '<br />' +
          (sat.current.sunlit ? 'sol directo' : 'en sombra') + ' · β ' + sat.current.betaDeg + '°' +
          '</div>' +
          '<button class="sat-del" type="button" data-id="' + escapeHtml(sat.id) + '" title="Quitar">×</button>';
        grid.appendChild(card);
      }
    }

    const select = $('#orbit-target');
    const previous = select.value;
    select.innerHTML = '';
    for (const sat of data.satellites) {
      const option = document.createElement('option');
      option.value = sat.id;
      option.textContent = sat.name;
      select.appendChild(option);
    }
    if (previous && data.satellites.some((s) => s.id === previous)) select.value = previous;

    const log = $('#orbit-log');
    log.innerHTML = '';
    for (const event of data.events) {
      const item = document.createElement('li');
      const time = new Date(event.at).toLocaleTimeString('es-ES');
      item.innerHTML =
        '<span>' + escapeHtml(time + ' · ' + event.satellite + ' · ' + event.detail) + '</span>' +
        '<span class="log-status' + (event.status === 'OK' ? '' : ' denied') + '">' + escapeHtml(event.status) + '</span>';
      log.appendChild(item);
    }
  }

  async function refreshOrbit() {
    const res = await fetch('/api/orbit', { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('No se pudo leer la constelación.');
    const data = await res.json();
    renderOrbit(data);
    return data;
  }

  async function openOrbit() {
    $('#orbit').hidden = false;
    orbitStatus('');
    try {
      const data = await refreshOrbit();
      orbitStatus(
        data.satellites.length + ' satélites · estación ' + data.station.name +
        ' (' + data.station.lat + ', ' + data.station.lon + ')',
      );
    } catch (err) {
      orbitStatus(err.message, 'bad');
    }
    clearInterval(orbitRefresh.id);
    orbitRefresh.id = setInterval(() => {
      if ($('#orbit').hidden) return;
      refreshOrbit().catch(() => {});
    }, 2000);
  }

  function closeOrbit() {
    $('#orbit').hidden = true;
    clearInterval(orbitRefresh.id);
    orbitRefresh.id = null;
  }

  async function deploySatellite(event) {
    event.preventDefault();
    const name = $('#orbit-name').value.trim();
    const altitudeKm = Number($('#orbit-alt').value);
    orbitStatus('Calculando órbita…');
    try {
      const res = await fetch('/api/orbit/deploy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, altitudeKm }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudo desplegar.');
      $('#orbit-name').value = '';
      orbitStatus(
        data.name + ': ' + data.current.altitudeKm + ' km · ' + data.current.speedKmS +
        ' km/s · periodo ' + data.periodMin + ' min',
        'ok',
      );
      await refreshOrbit();
    } catch (err) {
      orbitStatus(err.message, 'bad');
    }
  }

  async function runOrbitCommand(event) {
    event.preventDefault();
    const satId = $('#orbit-target').value;
    const action = $('#orbit-action').value;
    if (!satId) {
      orbitStatus('Despliega un satélite primero.', 'bad');
      return;
    }
    orbitStatus('Calculando…');
    try {
      const res = await fetch('/api/orbit/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ satId, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'El cálculo falló.');
      orbitStatus(data.message, 'ok');
      await refreshOrbit();
    } catch (err) {
      orbitStatus(err.message, 'bad');
    }
  }

  async function removeSatellite(id) {
    const res = await fetch('/api/orbit/' + encodeURIComponent(id), { method: 'DELETE' });
    if (!res.ok) throw new Error('No se pudo quitar el satélite.');
    await refreshOrbit();
  }

  /* ---------- Agente de ingeniería ---------- */

  const agent = { repo: null, proposal: '', task: '' };

  function agentStatus(text, kind) {
    const el = $('#agent-repo-status');
    el.className = 'modal-hint' + (kind ? ' ' + kind : '');
    el.textContent = text;
  }

  function renderRepo(data) {
    const body = $('#agent-repo-body');
    body.innerHTML = '';

    if (!data.found) {
      agentStatus(data.message || 'No se pudo leer el repositorio.', 'bad');
      return;
    }

    agent.repo = data.repo;
    agentStatus(
      data.repo.fullName + ' · rama ' + data.repo.defaultBranch +
      ' · último push ' + new Date(data.repo.pushedAt).toLocaleString('es-ES') +
      (data.cached ? ' (caché 60 s)' : ''),
      'ok',
    );

    const commits = document.createElement('div');
    commits.className = 'agent-box';
    commits.innerHTML = '<h4>Últimos commits</h4>';
    if (!data.commits.length) commits.innerHTML += '<span class="agent-meta">Sin commits visibles.</span>';
    for (const commit of data.commits) {
      const item = document.createElement('div');
      item.className = 'agent-item';
      item.innerHTML =
        '<a href="' + escapeHtml(commit.url) + '" target="_blank" rel="noopener noreferrer">' +
        escapeHtml(commit.message) + '</a>' +
        '<span class="agent-meta">' + escapeHtml(commit.sha + ' · ' + commit.author) + '</span>';
      commits.appendChild(item);
    }

    const pulls = document.createElement('div');
    pulls.className = 'agent-box';
    pulls.innerHTML = '<h4>Pull requests abiertas</h4>';
    if (!data.pulls.length) pulls.innerHTML += '<span class="agent-meta">Ninguna abierta.</span>';
    for (const pull of data.pulls) {
      const item = document.createElement('div');
      item.className = 'agent-item';
      item.innerHTML =
        '<a href="' + escapeHtml(pull.url) + '" target="_blank" rel="noopener noreferrer">' +
        escapeHtml('#' + pull.number + ' ' + pull.title) + '</a>' +
        '<span class="agent-meta">' + escapeHtml(pull.user + (pull.draft ? ' · borrador' : '')) + '</span>';
      pulls.appendChild(item);
    }

    body.appendChild(commits);
    body.appendChild(pulls);
  }

  // Consulta directa desde el navegador: usa la IP del visitante, que no
  // comparte la cuota anónima de GitHub con el resto de usuarios.
  async function fetchRepoFromBrowser(name) {
    const ghBase = 'https://api.github.com';
    const headers = { Accept: 'application/vnd.github+json' };
    const repoRes = await fetch(ghBase + '/repos/' + name, { headers });
    if (repoRes.status === 404) {
      return { found: false, reason: 'not_found', message: 'El repositorio no existe o es privado.' };
    }
    if (repoRes.status === 403 || repoRes.status === 429) {
      return {
        found: false,
        reason: 'rate_limited',
        message: 'GitHub limitó las consultas desde tu red. Espera unos minutos.',
      };
    }
    if (!repoRes.ok) throw new Error('GitHub respondió ' + repoRes.status + ' desde tu navegador.');

    const repo = await repoRes.json();
    const [commitsRes, pullsRes] = await Promise.all([
      fetch(ghBase + '/repos/' + name + '/commits?per_page=5', { headers }),
      fetch(ghBase + '/repos/' + name + '/pulls?state=open&per_page=5', { headers }),
    ]);

    const commits = commitsRes.ok
      ? (await commitsRes.json()).map((c) => ({
          sha: String(c.sha || '').slice(0, 7),
          message: String((c.commit && c.commit.message) || '').split('\n')[0].slice(0, 120),
          author: (c.commit && c.commit.author && c.commit.author.name) || '',
          date: (c.commit && c.commit.author && c.commit.author.date) || null,
          url: c.html_url,
        }))
      : [];

    const pulls = pullsRes.ok
      ? (await pullsRes.json()).map((p) => ({
          number: p.number,
          title: String(p.title || '').slice(0, 120),
          user: (p.user && p.user.login) || '',
          draft: Boolean(p.draft),
          updatedAt: p.updated_at,
          url: p.html_url,
        }))
      : [];

    return {
      found: true,
      direct: true,
      repo: {
        fullName: repo.full_name,
        private: Boolean(repo.private),
        defaultBranch: repo.default_branch,
        pushedAt: repo.pushed_at,
        stars: repo.stargazers_count,
        url: repo.html_url,
        openIssues: repo.open_issues_count,
      },
      commits,
      pulls,
    };
  }

  async function loadRepo(event) {
    if (event) event.preventDefault();
    const name = $('#agent-repo').value.trim();
    if (!name) {
      agentStatus('Escribe propietario/repositorio.', 'bad');
      return;
    }
    agentStatus('Leyendo el repositorio en GitHub…');
    try {
      const res = await fetch('/api/repo?name=' + encodeURIComponent(name), { headers: { Accept: 'application/json' } });
      let data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'GitHub respondió ' + res.status + '.');

      if (!data.found && data.reason === 'rate_limited') {
        agentStatus('Cuota del servidor agotada; consultando GitHub desde tu navegador…');
        const direct = await fetchRepoFromBrowser(name);
        if (!direct.found) {
          renderRepo(direct);
          return;
        }
        data = direct;
      }

      renderRepo(data);
      if (data.direct) {
        agentStatus(
          data.repo.fullName + ' · rama ' + data.repo.defaultBranch +
          ' · leído desde tu navegador (IP propia)',
          'ok',
        );
      }
    } catch (err) {
      agentStatus(err.message, 'bad');
    }
  }

  // Trae del repositorio los archivos que menciona la tarea para que la
  // propuesta hable del código real y no de un proyecto imaginario.
  async function fetchRepoSources(repoName, task) {
    const ghBase = 'https://api.github.com';
    const headers = { Accept: 'application/vnd.github+json' };
    const repo = agent.repo || {};
    const branch = repo.defaultBranch || 'main';

    const treeRes = await fetch(
      ghBase + '/repos/' + repoName + '/git/trees/' + encodeURIComponent(branch) + '?recursive=1',
      { headers },
    );
    if (!treeRes.ok) return { files: [], reason: 'árbol de archivos no disponible' };
    const tree = await treeRes.json();
    const paths = (tree.tree || [])
      .filter((node) => node.type === 'blob')
      .map((node) => node.path)
      .filter((path) => /\.(js|mjs|cjs|html|css|json|md)$/i.test(path))
      .filter((path) => !/node_modules|package-lock|\.min\./i.test(path));

    const words = (task.toLowerCase().match(/[a-záéíóúñ]{4,}/g) || []).slice(0, 12);
    const ranked = paths
      .map((path) => ({
        path,
        score: words.filter((word) => path.toLowerCase().includes(word)).length,
      }))
      .sort((a, b) => b.score - a.score);

    const chosen = ranked.filter((item) => item.score > 0).slice(0, 2).map((item) => item.path);
    const files = [];
    for (const path of chosen) {
      const fileRes = await fetch(
        ghBase + '/repos/' + repoName + '/contents/' + path + '?ref=' + encodeURIComponent(branch),
        { headers },
      );
      if (!fileRes.ok) continue;
      const payload = await fileRes.json();
      if (!payload.content) continue;
      const bytes = Uint8Array.from(atob(payload.content.replace(/\n/g, '')), (c) => c.charCodeAt(0));
      files.push({ path, text: new TextDecoder().decode(bytes).slice(0, 3500) });
    }
    return { files, others: ranked.slice(chosen.length, chosen.length + 5).map((item) => item.path) };
  }

  function proposalPrompt(task, sources) {
    const repo = agent.repo || {};
    const context = sources && sources.files && sources.files.length
      ? sources.files
          .map((file) => '--- ' + file.path + ' ---\n' + file.text)
          .join('\n\n')
      : '(sin archivos del repositorio; si falta contexto, dilo en vez de inventarlo)';

    return `Actúa como ingeniero de software senior. Repositorio: ${repo.fullName || '(sin leer)'}, rama ${repo.defaultBranch || 'main'}.

Archivos reales del proyecto:
${context}

Tarea: ${task}

Responde en español con estas secciones y nada más:
## Diagnóstico
Qué hay que cambiar y por qué (2-4 frases).
## Parche propuesto
Un bloque \`\`\`diff unificado con el archivo y las líneas que cambian.
## Pruebas
Comandos exactos para verificarlo.
## Riesgos
Qué puede romper y cómo revertirlo.

No inventes archivos, funciones ni APIs que no existan en el proyecto descrito. Si falta contexto, dilo.`;
  }

  function extractDiff(text) {
    const match = text.match(/```diff\n([\s\S]*?)```/);
    if (match) return match[1].trim();
    const anyBlock = text.match(/```[a-z]*\n([\s\S]*?)```/);
    return anyBlock ? anyBlock[1].trim() : text.trim();
  }

  async function generateProposal(event) {
    event.preventDefault();
    const task = $('#agent-task').value.trim();
    const log = $('#agent-log');
    const diff = $('#agent-diff');

    if (task.length < 5) {
      agentStatus('Describe la mejora con al menos 5 caracteres.', 'bad');
      return;
    }

    agent.task = task;
    log.hidden = false;
    log.textContent = '> preparando contexto del repositorio\n';
    diff.hidden = true;
    $('#agent-copy').hidden = true;
    $('#agent-save').hidden = true;

    const started = Date.now();
    try {
      if (!agent.repo) await loadRepo();
      log.textContent += '> modelo: ' + (state.status && state.status.provider ? state.status.provider.model : 'proveedor') + '\n';
      log.textContent += '> generando propuesta…';

      let sources = { files: [] };
      try {
        sources = await fetchRepoSources($('#agent-repo').value.trim(), task);
        if (sources.files.length) {
          log.textContent += '\n> contexto: ' + sources.files.map((f) => f.path).join(', ');
        } else {
          log.textContent += '\n> contexto: sin archivos coincidentes';
        }
      } catch {
        log.textContent += '\n> contexto: no se pudo leer el árbol del repositorio';
      }

      const text = await askText(proposalPrompt(task, sources));
      if (!text.trim()) throw new Error('El modelo devolvió una propuesta vacía.');

      agent.proposal = text.trim();
      log.textContent += '\n> listo en ' + ((Date.now() - started) / 1000).toFixed(1) + ' s · ' +
        agent.proposal.split('\n').length + ' líneas';

      diff.hidden = false;
      diff.textContent = extractDiff(agent.proposal);
      $('#agent-copy').hidden = false;
      $('#agent-save').hidden = false;
    } catch (err) {
      log.textContent += '\n> error: ' + err.message;
      agentStatus('No se pudo generar la propuesta: ' + err.message, 'bad');
    }
  }

  async function copyProposal() {
    if (!agent.proposal) return;
    try {
      await navigator.clipboard.writeText(agent.proposal);
      agentStatus('Propuesta copiada al portapapeles.', 'ok');
    } catch {
      agentStatus('El navegador bloqueó el portapapeles: selecciona el texto y copia a mano.', 'bad');
    }
  }

  async function saveProposal() {
    if (!agent.proposal) return;
    try {
      const res = await fetch('/api/knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: (agent.repo ? agent.repo.fullName + ': ' : '') + agent.task,
          content: agent.proposal,
          model: currentModelLabel(),
          collection: 'propuestas_codigo',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'No se pudo guardar.');
      agentStatus('Propuesta guardada en GlenisDB (colección propuestas_codigo).', 'ok');
    } catch (err) {
      agentStatus(err.message, 'bad');
    }
  }

  async function openAgent() {
    $('#agent').hidden = false;
    if (!agent.repo) await loadRepo().catch(() => {});
    $('#agent-task').focus();
  }

  function closeAgent() {
    $('#agent').hidden = true;
  }

  /* ---------- Proveedores ---------- */

  const presets = { loaded: false, list: [] };

  async function loadPresets() {
    if (presets.loaded) return;
    try {
      const res = await fetch('/api/providers', { headers: { Accept: 'application/json' } });
      const data = await res.json();
      presets.list = data.providers || [];
      presets.loaded = true;
      renderPresets();
    } catch {
      presets.loaded = false;
    }
  }

  function renderPresets() {
    const row = $('#preset-row');
    row.innerHTML = '';
    for (const provider of presets.list) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'preset-pill';
      button.textContent = provider.label;
      button.title = provider.free;
      button.addEventListener('click', () => {
        $('#cfg-base').value = provider.baseUrl;
        $('#cfg-model').value = provider.models[0];
        $('#cfg-key').placeholder = provider.keyHint;
        document.querySelectorAll('.preset-pill').forEach((pill) => pill.classList.remove('active'));
        button.classList.add('active');
        const hint = $('#cfg-feedback');
        hint.className = 'modal-hint';
        hint.textContent = provider.label + ' · ' + provider.free + ' · modelos: ' + provider.models.join(', ');
      });
      row.appendChild(button);
    }
  }

  /* ---------- Envío ---------- */

  function historyPayload(systemPrompt) {
    const recent = state.messages.slice(-20).map(({ role, content }) => ({ role, content }));
    return [{ role: 'system', content: systemPrompt }, ...recent];
  }

  async function consumeSSE(res, handlers) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const chunk = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        let event = 'message';
        let data = '';
        for (const line of chunk.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (!data) continue;

        let payload;
        try { payload = JSON.parse(data); } catch { continue; }

        if (event === 'delta' && typeof payload.delta === 'string') {
          handlers.onDelta(payload.delta);
        } else if (event === 'meta') {
          handlers.onMeta(payload);
        } else if (event === 'done') {
          handlers.onDone(payload);
        } else if (event === 'error') {
          throw new Error(payload.message || 'El proveedor devolvió un error.');
        } else if (event === 'message') {
          const delta = payload && payload.choices && payload.choices[0] && payload.choices[0].delta;
          if (delta && typeof delta.content === 'string') handlers.onDelta(delta.content);
          if (payload && payload.model) handlers.onMeta({ model: payload.model });
        }
      }
    }
  }

  async function streamDirect(onDelta, onMeta) {
    const cfgRes = await fetch('/api/config?mode=' + encodeURIComponent(state.mode), {
      headers: { Accept: 'application/json' },
    });
    if (!cfgRes.ok) throw new Error('No hay configuración del proveedor.');
    const cfg = await cfgRes.json();
    if (!cfg.direct) throw new Error('Modo directo no disponible.');

    const res = await fetch(cfg.provider.baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: cfg.provider.model,
        messages: historyPayload(cfg.systemPrompt),
        temperature: cfg.temperature,
        stream: true,
      }),
      signal: state.controller.signal,
    });

    if (!res.ok) throw new Error('El proveedor respondió ' + res.status + '.');

    const type = res.headers.get('content-type') || '';
    if (!type.includes('event-stream')) {
      const data = await res.json();
      const text = data && data.choices && data.choices[0] && data.choices[0].message
        ? data.choices[0].message.content
        : '';
      if (typeof text !== 'string' || !text.trim()) throw new Error('Respuesta vacía del proveedor.');
      onDelta(text);
      return;
    }

    await consumeSSE(res, { onDelta, onMeta: (p) => onMeta(p), onDone: () => {} });
  }

  async function streamServer(message, onDelta, onMeta, onDone) {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, providerHeaders()),
      body: JSON.stringify({ sessionId: state.sessionId, message, mode: state.mode, stream: true }),
      signal: state.controller.signal,
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'El servidor devolvió ' + res.status + '.');
    }

    await consumeSSE(res, { onDelta, onMeta, onDone });
  }

  async function sendMessage(text) {
    const message = (text || '').trim();
    if (!message || state.busy) return;

    welcomeEl.style.display = 'none';
    state.messages.push({ role: 'user', content: message, at: Date.now() });
    createMessageEl('user', message);
    persist();
    scrollToBottom();

    inputEl.value = '';
    autoGrow();

    const { bubble } = createMessageEl('assistant', '');
    bubble.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
    scrollToBottom();

    setBusy(true);
    state.controller = new AbortController();
    const started = Date.now();
    let answer = '';

    const paint = () => {
      if (!answer) return;
      bubble.innerHTML = renderMarkdown(answer);
      bubble.classList.add('cursor');
      scrollToBottom();
    };

    const onDelta = (delta) => {
      answer += delta;
      paint();
    };

    try {
      if (isCustomProvider()) {
        await streamServer(message, onDelta, (p) => { metaModel.textContent = p.model || 'modelo'; }, (p) => {
          metaLatency.textContent = (((p && p.elapsedMs) || Date.now() - started) / 1000).toFixed(1) + ' s';
        });
      } else {
        try {
          const directLabel = ((state.status && state.status.provider && state.status.provider.model) || 'openai') + ' · directo';
          metaModel.textContent = directLabel;
          await streamDirect(onDelta, () => { metaModel.textContent = directLabel; });
          if (!answer.trim()) throw new Error('Respuesta vacía.');
        } catch (directErr) {
          if (directErr.name === 'AbortError' || answer.trim()) throw directErr;
          await streamServer(message, onDelta, (p) => { metaModel.textContent = p.model || 'modelo'; }, (p) => {
            metaLatency.textContent = (((p && p.elapsedMs) || Date.now() - started) / 1000).toFixed(1) + ' s';
          });
        }
      }

      if (!answer.trim()) throw new Error('La respuesta llegó vacía. Intenta de nuevo.');

      if (!metaLatency.textContent) {
        metaLatency.textContent = ((Date.now() - started) / 1000).toFixed(1) + ' s';
      }

      bubble.classList.remove('cursor');
      bubble.innerHTML = renderMarkdown(answer);
      state.messages.push({ role: 'assistant', content: answer, at: Date.now() });
      persist();
      speak(answer);
    } catch (err) {
      const aborted = err.name === 'AbortError';
      bubble.classList.remove('cursor');
      if (answer.trim()) {
        bubble.innerHTML = renderMarkdown(answer);
        state.messages.push({ role: 'assistant', content: answer, at: Date.now() });
        persist();
        if (aborted) bubble.insertAdjacentHTML('beforeend', '<p><em>(detenido)</em></p>');
      } else if (aborted) {
        bubble.classList.add('error');
        bubble.textContent = 'Generación detenida.';
      } else {
        bubble.classList.add('error');
        const needsSettings = /límite|clave|proveedor/i.test(err.message);
        bubble.innerHTML = escapeHtml('No se pudo completar la respuesta: ' + err.message) +
          (needsSettings ? '<p><button class="link open-settings" type="button">Abrir Ajustes</button></p>' : '');
      }
    } finally {
      setBusy(false);
      state.controller = null;
      scrollToBottom();
    }
  }

  /* ---------- Estado del servidor ---------- */

  async function refreshStatus() {
    try {
      const res = await fetch('/api/status', { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('status ' + res.status);
      const data = await res.json();
      state.status = data;
      statusPill.classList.add('online');
      statusPill.classList.remove('offline');
      const modelName = isCustomProvider()
        ? (state.provider.model || 'tu modelo')
        : (data.provider.model || 'IA');
      statusText.textContent = 'En línea · ' + modelName;
      statusPill.title =
        'v' + data.version + ' · ' +
        (isCustomProvider() ? 'clave propia (' + state.provider.baseUrl + ')' : data.provider.label) +
        ' · uptime ' + data.uptimeSeconds + 's' +
        ' · sesiones ' + data.sessions + ' · mensajes ' + data.stats.messages;
      metaModel.textContent = modelName;
      document.title = 'Glenis IA';
    } catch {
      statusPill.classList.add('offline');
      statusPill.classList.remove('online');
      statusText.textContent = 'Sin conexión';
      metaModel.textContent = '—';
    }
  }

  /* ---------- Tema ---------- */

  const THEME_KEY = 'glenis.theme';

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* almacenamiento bloqueado */ }
    const btn = $('#btn-theme');
    if (btn) btn.textContent = theme === 'light' ? 'Modo oscuro' : 'Modo claro';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#F6FBF2' : '#0F1510');
  }

  function initTheme() {
    let saved = null;
    try { saved = localStorage.getItem(THEME_KEY); } catch { /* almacenamiento bloqueado */ }
    const prefersLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
    applyTheme(saved === 'light' || saved === 'dark' ? saved : (prefersLight ? 'light' : 'dark'));
  }

  /* ---------- Acciones ---------- */

  function newChat() {
    if (state.busy && state.controller) state.controller.abort();
    const previous = state.sessionId;
    fetch('/api/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: previous }),
    }).catch(() => {});
    state.sessionId = uuid();
    state.messages = [];
    localStorage.setItem(STORE.session, state.sessionId);
    persist();
    renderConversation();
    inputEl.focus();
  }

  function exportConversation() {
    if (!state.messages.length) return;
    const lines = ['# Conversación con Glenis IA', '', 'Fecha: ' + new Date().toLocaleString(), ''];
    for (const msg of state.messages) {
      lines.push('## ' + (msg.role === 'user' ? 'Tú' : 'Glenis IA'), '', msg.content, '');
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'glenis-ia-' + new Date().toISOString().slice(0, 10) + '.md';
    a.click();
    URL.revokeObjectURL(url);
  }

  function openAbout() { $('#about').hidden = false; }
  function closeAbout() { $('#about').hidden = true; }

  function openSettings() {
    const p = state.provider || {};
    $('#cfg-base').value = p.baseUrl || '';
    $('#cfg-model').value = p.model || '';
    $('#cfg-key').value = p.apiKey || '';
    const fb = $('#cfg-feedback');
    fb.className = 'modal-hint';
    fb.textContent = isCustomProvider()
      ? 'Clave guardada en este navegador.'
      : 'Ahora usas el proveedor público sin clave (1 respuesta cada 45 s).';
    $('#settings').hidden = false;
    loadPresets();
    $('#cfg-base').focus();
  }

  function closeSettings() { $('#settings').hidden = true; }

  function saveSettings() {
    state.provider = {
      baseUrl: $('#cfg-base').value.trim().replace(/\/+$/, ''),
      model: $('#cfg-model').value.trim(),
      apiKey: $('#cfg-key').value.trim(),
    };
    try { localStorage.setItem(STORE.provider, JSON.stringify(state.provider)); } catch { /* almacenamiento bloqueado */ }
    const fb = $('#cfg-feedback');
    fb.className = 'modal-hint ok';
    fb.textContent = isCustomProvider()
      ? 'Guardado: tus próximas respuestas usarán tu proveedor.'
      : 'Guardado: se usará el proveedor público sin clave.';
    refreshStatus();
  }

  async function testSettings() {
    saveSettings();
    const fb = $('#cfg-feedback');
    fb.className = 'modal-hint';
    fb.textContent = 'Probando conexión…';
    try {
      const startedAt = Date.now();
      const res = await fetch('/api/check', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, providerHeaders()),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Error ' + res.status);
      const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
      const sample = data.sample ? ' · «' + String(data.sample).slice(0, 60) + '»' : '';
      fb.className = 'modal-hint ok';
      fb.textContent = 'Conexión correcta con ' + data.provider + ' · ' + data.model +
        ' · ' + elapsed + ' s' + sample;
    } catch (err) {
      fb.className = 'modal-hint bad';
      fb.textContent = 'Falló: ' + err.message;
    }
  }

  function clearKey() {
    state.provider = { baseUrl: '', model: '', apiKey: '' };
    try { localStorage.removeItem(STORE.provider); } catch { /* almacenamiento bloqueado */ }
    $('#cfg-key').value = '';
    const fb = $('#cfg-feedback');
    fb.className = 'modal-hint';
    fb.textContent = 'Clave eliminada: se usará el proveedor público sin clave.';
    refreshStatus();
  }

  /* ---------- Eventos ---------- */

  formEl.addEventListener('submit', (event) => {
    event.preventDefault();
    if (state.busy) {
      if (state.controller) state.controller.abort();
      return;
    }
    sendMessage(inputEl.value);
  });

  inputEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (!state.busy) sendMessage(inputEl.value);
    }
  });
  inputEl.addEventListener('input', autoGrow);

  document.querySelectorAll('.mode').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mode = btn.dataset.mode;
      document.querySelectorAll('.mode').forEach((b) => b.classList.toggle('active', b === btn));
      persist();
      inputEl.focus();
    });
  });

  document.querySelectorAll('.suggestions button').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.mode) {
        state.mode = btn.dataset.mode;
        document.querySelectorAll('.mode').forEach((b) => b.classList.toggle('active', b.dataset.mode === state.mode));
      }
      sendMessage(btn.dataset.prompt);
    });
  });

  chatEl.addEventListener('click', async (event) => {
    if (event.target.closest('button.open-settings')) {
      openSettings();
      return;
    }
    const btn = event.target.closest('button.copy');
    if (!btn) return;
    const code = btn.closest('.code-block').querySelector('code');
    try {
      await navigator.clipboard.writeText(code.textContent);
      btn.textContent = 'Copiado';
      setTimeout(() => { btn.textContent = 'Copiar'; }, 1500);
    } catch {
      btn.textContent = 'No disponible';
    }
  });

  function enableVoiceForReply() {
    if (state.tts) return;
    state.tts = true;
    localStorage.setItem(STORE.tts, '1');
    ttsBtn.setAttribute('aria-pressed', 'true');
    if (ttsBtn.firstChild && ttsBtn.firstChild.nodeType === 3) {
      ttsBtn.firstChild.textContent = 'Voz activa';
    }
  }

  micBtn.addEventListener('click', () => {
    enableVoiceForReply();
    const voz = window.GlenisVoz;
    if (voz && voz.isRecording()) {
      voz.stopRecording();
      return;
    }
    if (isCustomProvider() && voz) {
      dictateWithRecording();
      return;
    }
    if (!recognition) {
      dictateWithRecording();
      return;
    }
    try {
      if (micBtn.classList.contains('recording')) recognition.stop();
      else recognition.start();
    } catch {
      recognition.stop();
    }
  });

  ttsBtn.addEventListener('click', () => {
    state.tts = !state.tts;
    ttsBtn.setAttribute('aria-pressed', String(state.tts));
    if (!state.tts && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    persist();
  });

  $('#btn-theme').addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  });
  $('#btn-new').addEventListener('click', newChat);
  $('#btn-export').addEventListener('click', exportConversation);
  $('#btn-about').addEventListener('click', openAbout);
  $('#btn-about-2').addEventListener('click', openAbout);
  $('#btn-close-about').addEventListener('click', closeAbout);
  $('#btn-agent').addEventListener('click', openAgent);
  $('#btn-close-agent').addEventListener('click', closeAgent);
  $('#agent-repo-form').addEventListener('submit', loadRepo);
  $('#agent-task-form').addEventListener('submit', generateProposal);
  $('#agent-copy').addEventListener('click', copyProposal);
  $('#agent-save').addEventListener('click', saveProposal);
  $('#agent').addEventListener('click', (event) => { if (event.target.id === 'agent') closeAgent(); });
  $('#btn-orbit').addEventListener('click', openOrbit);
  $('#btn-close-orbit').addEventListener('click', closeOrbit);
  $('#orbit-form').addEventListener('submit', deploySatellite);
  $('#orbit-cmd').addEventListener('submit', runOrbitCommand);
  $('#orbit').addEventListener('click', (event) => { if (event.target.id === 'orbit') closeOrbit(); });
  $('#orbit-grid').addEventListener('click', async (event) => {
    const button = event.target.closest('.sat-del');
    if (!button) return;
    try {
      await removeSatellite(button.dataset.id);
    } catch (err) {
      orbitStatus(err.message, 'bad');
    }
  });
  $('#btn-learn').addEventListener('click', openLearn);

  // Enlaces del tipo /?panel=orbit abren el panel correspondiente al cargar.
  const deepPanel = new URLSearchParams(location.search).get('panel');
  if (deepPanel === 'orbit') openOrbit();
  if (deepPanel === 'aprender') openLearn();
  if (deepPanel === 'agent') openAgent();
  $('#btn-close-learn').addEventListener('click', closeLearn);
  $('#learn-form').addEventListener('submit', runResearch);
  $('#learn').addEventListener('click', (event) => { if (event.target.id === 'learn') closeLearn(); });
  $('#learn-entries').addEventListener('click', async (event) => {
    const button = event.target.closest('.entry-delete');
    if (!button) return;
    try {
      await deleteEntry(button.dataset.id);
    } catch (err) {
      const status = $('#learn-status');
      status.className = 'modal-hint bad';
      status.textContent = err.message;
    }
  });
  $('#btn-settings').addEventListener('click', openSettings);
  $('#btn-close-settings').addEventListener('click', closeSettings);
  $('#btn-cfg-save').addEventListener('click', saveSettings);
  $('#btn-cfg-test').addEventListener('click', testSettings);
  $('#btn-cfg-clear').addEventListener('click', clearKey);
  $('#about').addEventListener('click', (event) => { if (event.target.id === 'about') closeAbout(); });
  $('#settings').addEventListener('click', (event) => { if (event.target.id === 'settings') closeSettings(); });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeAbout();
      closeSettings();
      closeLearn();
      closeOrbit();
      closeAgent();
      if (state.busy && state.controller) state.controller.abort();
    }
  });

  /* ---------- Init ---------- */

  loadState();
  initTheme();
  document.querySelectorAll('.mode').forEach((b) => b.classList.toggle('active', b.dataset.mode === state.mode));
  ttsBtn.setAttribute('aria-pressed', String(state.tts));
  setupSpeechRecognition();
  renderConversation();
  autoGrow();
  refreshStatus();
  setInterval(refreshStatus, 20000);
  inputEl.focus();
})();
