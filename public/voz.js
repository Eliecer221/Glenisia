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
    rec.continuous = false;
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
      state.listening = false;
      if (event.error !== 'aborted' && handlers.onError) handlers.onError(listenErrorText(event.error));
    };

    rec.onend = () => {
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

  function stopSpeaking() {
    if (canSpeak()) window.speechSynthesis.cancel();
  }

  function speaking() {
    return canSpeak() ? window.speechSynthesis.speaking : false;
  }

  window.GlenisVoz = { canListen, canSpeak, listen, stop, speak, stopSpeaking, speaking, listenErrorText };
})();
