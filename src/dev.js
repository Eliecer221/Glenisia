// Taller de auto-desarrollo: genera código real a partir de un objetivo y
// guarda las propuestas para que el dueño las revise. Nunca aplica cambios
// sobre el código en ejecución.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SYSTEM = [
  'Eres el taller de auto-desarrollo de Glenis IA, un ingeniero de software senior.',
  'Devuelve código completo y ejecutable para el objetivo pedido: sin pseudocódigo,',
  'sin "TODO" y sin funciones vacías. Incluye los imports, el manejo de errores y,',
  'si aporta, pruebas ejecutables. Separa cada archivo en un bloque de código con su',
  'ruta en la primera línea como comentario. Después de los bloques, explica en',
  'máximo ocho líneas cómo se ejecuta y qué decisiones tomaste.',
  'Si el objetivo pide dañar sistemas, vulnerar cuentas ajenas, minar criptomonedas',
  'o algo ilegal, dilo en una línea y no escribas ese código; ofrece la alternativa',
  'legítima más cercana.',
].join(' ');

function buildMessages({ goal, language, context }) {
  const parts = [`Objetivo: ${goal}`];
  if (language) parts.push(`Lenguaje o plataforma preferida: ${language}`);
  if (context) parts.push(`Contexto o restricciones del proyecto:\n${context}`);
  return [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: parts.join('\n\n') },
  ];
}

const FENCE = /```([a-zA-Z0-9+#._-]*)\n([\s\S]*?)```/g;
const EXT_LANG = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', tsx: 'typescript',
  jsx: 'javascript', py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin',
  cs: 'csharp', php: 'php', css: 'css', html: 'html', json: 'json', sql: 'sql', sh: 'bash',
  yml: 'yaml', yaml: 'yaml', md: 'markdown',
};

function languageFor(filePath) {
  const ext = String(filePath || '').split('.').pop().toLowerCase();
  return EXT_LANG[ext] || '';
}

function codeFromFences(text, blocks) {
  let match;
  FENCE.lastIndex = 0;
  while ((match = FENCE.exec(text)) !== null) {
    const code = match[2].replace(/\s+$/, '');
    if (!code.trim()) continue;
    const fileMatch = /^\s*(?:\/\/|#|--|\/\*)\s*([\w./@-]+\.[a-zA-Z0-9]{1,6})/.exec(code.split('\n')[0]);
    const file = fileMatch ? fileMatch[1] : null;
    blocks.push({
      language: (match[1] || languageFor(file) || '').toLowerCase(),
      file,
      code,
      bytes: Buffer.byteLength(code),
    });
  }
  return blocks.length > 0;
}

// Algunos modelos escriben cada archivo precedido por su ruta en una línea suelta
// ("# src/app.js") sin vallas de código: se reconstruyen los bloques igual.
function codeFromHeadings(text) {
  const blocks = [];
  const prose = [];
  let current = null;
  let closed = false;
  const pathInHeading = (line) => {
    const match = /^\s{0,3}(?:#{1,4}\s*|\/\/\s*)?\/?(?:[\w.@-]+\/)*[\w.@-]+\.[A-Za-z0-9]{1,6}\s*$/.exec(line);
    if (match) return line.trim().replace(/^#{1,4}\s*/, '').replace(/^\/\/\s*/, '').trim();
    return match ? match[1] : null;
  };
  text.split('\n').forEach((line) => {
    const filePath = pathInHeading(line);
    if (filePath && !closed) {
      current = { language: languageFor(filePath), file: filePath, code: [], bytes: 0 };
      blocks.push(current);
      return;
    }
    if (!current) {
      prose.push(line);
      return;
    }
    if (/^\s{0,3}#{1,4}\s+\S/.test(line)) {
      closed = true;
      current = null;
      prose.push(line);
      return;
    }
    current.code.push(line);
  });

  const kept = blocks
    .map((block) => {
      const code = block.code.join('\n').replace(/\s+$/, '');
      return { ...block, code, bytes: Buffer.byteLength(code) };
    })
    .filter((block) => block.code.trim().length > 0);
  return { blocks: kept, prose: prose.join('\n') };
}

const PATH_TEXT = '[ \\t]{0,3}(?:#{1,4}[ \\t]*)?\\/?(?:[\\w.@-]+\\/)*(?=[\\w.@-]*[A-Za-z])[\\w.@-]+\\.[A-Za-z][A-Za-z0-9]{0,5}[ \\t]*';
const PATH_ONE = new RegExp('^' + PATH_TEXT + '$');
const PATH_ALL = new RegExp(PATH_TEXT, 'gm');

function pathLines(text) {
  return [...String(text).matchAll(PATH_ALL)].map((m) => m[0].trim().replace(/^#{1,4}\s*/, ''));
}

function extractCode(text) {
  const blocks = [];
  const hasFences = codeFromFences(text, blocks);
  if (hasFences) {
    // Hay modelos que escriben la ruta del archivo después del bloque, no dentro.
    const missing = blocks.filter((block) => !block.file);
    if (missing.length) {
      const paths = pathLines(text);
      missing.forEach((block, index) => {
        const file = paths[index];
        if (!file) return;
        block.file = file;
        block.language = block.language || languageFor(file);
      });
    }
    const prose = text
      .replace(FENCE, '')
      .split('\n')
      .filter((line) => !PATH_ONE.test(line))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return { blocks, prose };
  }
  const split = codeFromHeadings(text);
  return { blocks: split.blocks, prose: split.prose.replace(/\n{3,}/g, '\n\n').trim() };
}

class DevStore {
  constructor(file) {
    this.file = file || path.join(__dirname, '..', 'data', 'dev.json');
  }

  read() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  write(items) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(items.slice(0, 200), null, 2));
  }

  save(entry) {
    const items = this.read();
    const record = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      status: 'pendiente',
      goal: String(entry.goal || '').slice(0, 500),
      language: String(entry.language || '').slice(0, 40),
      model: String(entry.model || '').slice(0, 80),
      prose: String(entry.prose || '').slice(0, 4000),
      blocks: (entry.blocks || []).slice(0, 12).map((block) => ({
        language: String(block.language || '').slice(0, 20),
        file: block.file ? String(block.file).slice(0, 120) : null,
        code: String(block.code || '').slice(0, 40000),
        bytes: Number(block.bytes) || 0,
      })),
    };
    items.unshift(record);
    this.write(items);
    return record;
  }

  approve(id) {
    const items = this.read();
    const found = items.find((item) => item.id === id);
    if (!found) return null;
    found.status = 'aprobada';
    found.approvedAt = new Date().toISOString();
    this.write(items);
    return found;
  }

  list(limit = 20) {
    return this.read().slice(0, limit);
  }
}

module.exports = { SYSTEM, buildMessages, extractCode, languageFor, DevStore };
