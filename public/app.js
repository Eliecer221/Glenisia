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

  function speak(text) {
    if (!state.tts || !('speechSynthesis' in window)) return;
    const clean = String(text).replace(/```[\s\S]*?```/g, ' bloque de código ').replace(/[*_#>`]/g, '');
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean.slice(0, 4000));
    utterance.lang = 'es-ES';
    utterance.rate = 1.02;
    window.speechSynthesis.speak(utterance);
  }

  let recognition = null;
  function setupSpeechRecognition() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      micBtn.disabled = true;
      micBtn.title = 'Tu navegador no soporta dictado por voz';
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
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        transcript += event.results[i][0].transcript;
      }
      inputEl.value = transcript.trim();
      autoGrow();
    };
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
      const res = await fetch('/api/check', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, providerHeaders()),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Error ' + res.status);
      fb.className = 'modal-hint ok';
      fb.textContent = 'Conexión correcta con ' + data.provider + ' · ' + data.model + '.';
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

  micBtn.addEventListener('click', () => {
    if (!recognition) return;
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
