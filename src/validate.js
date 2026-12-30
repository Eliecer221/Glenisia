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
  const image = validateImage(body.image);
  return { sessionId, message, mode, stream, image };
}

// Imagen opcional (captura de cámara): solo data URL JPEG/PNG y tamaño acotado.
const IMAGE_PATTERN = /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/;
const MAX_IMAGE_CHARS = 2_500_000;

function validateImage(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string' || !IMAGE_PATTERN.test(raw)) {
    throw new ValidationError('La imagen debe ser una data URL JPEG o PNG en base64.');
  }
  if (raw.length > MAX_IMAGE_CHARS) {
    throw new ValidationError('La imagen supera el límite de 2,5 MB.');
  }
  return raw;
}

function validateSession(body) {
  const sessionId = String(body?.sessionId || '');
  if (!SESSION_PATTERN.test(sessionId)) throw new ValidationError('sessionId inválido.');
  return { sessionId };
}

module.exports = { validateChat, validateSession, validateImage, ValidationError, MAX_MESSAGE_CHARS };
