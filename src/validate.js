const SESSION_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_MESSAGE_CHARS = 8000;

class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
  }
}

function validateChat(body) {
  if (!body || typeof body !== 'object') throw new ValidationError('Cuerpo JSON requerido.');
  const sessionId = String(body.sessionId || '');
  if (!SESSION_PATTERN.test(sessionId)) {
    throw new ValidationError('sessionId inválido: usa 8-64 caracteres alfanuméricos, guion o guion bajo.');
  }
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message) throw new ValidationError('El mensaje no puede estar vacío.');
  if (message.length > MAX_MESSAGE_CHARS) {
    throw new ValidationError(`El mensaje supera el límite de ${MAX_MESSAGE_CHARS} caracteres.`);
  }
  const mode = typeof body.mode === 'string' ? body.mode.toLowerCase() : 'asistente';
  const stream = body.stream !== false;
  return { sessionId, message, mode, stream };
}

function validateSession(body) {
  const sessionId = String(body?.sessionId || '');
  if (!SESSION_PATTERN.test(sessionId)) throw new ValidationError('sessionId inválido.');
  return { sessionId };
}

module.exports = { validateChat, validateSession, ValidationError, MAX_MESSAGE_CHARS };
