const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const MAX_ENTRIES = 500;
const MAX_CONTENT = 20000;
const COLLECTIONS = ['investigaciones_ia', 'propuestas_codigo', 'notas', 'codigo_validado'];
const DEFAULT_COLLECTION = 'investigaciones_ia';

function defaultFile() {
  const dir = process.env.GLENIS_DATA_DIR || path.join(__dirname, '..', 'data');
  return path.join(dir, 'knowledge.json');
}

class Knowledge {
  constructor({ file } = {}) {
    this.file = file || defaultFile();
    this.state = { version: 1, entries: [] };
    this.ready = this._load();
    this.saving = null;
  }

  async _load() {
    try {
      const raw = await fs.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.entries)) {
        this.state = { version: 1, entries: parsed.entries.slice(0, MAX_ENTRIES) };
      }
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn('[knowledge] lectura fallida:', err.message);
    }
  }

  async _write() {
    const payload = JSON.stringify(this.state, null, 2);
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, payload);
    await fs.rename(tmp, this.file);
  }

  _persist() {
    if (this.saving) return this.saving;
    this.saving = this._write()
      .catch((err) => console.warn('[knowledge] guardado fallido:', err.message))
      .finally(() => { this.saving = null; });
    return this.saving;
  }

  async add({ topic, content, model = '', collection = DEFAULT_COLLECTION }) {
    await this.ready;
    const entry = {
      id: crypto.randomUUID(),
      collection: COLLECTIONS.includes(collection) ? collection : DEFAULT_COLLECTION,
      topic: String(topic || '').trim().slice(0, 160),
      content: String(content || '').trim().slice(0, MAX_CONTENT),
      model: String(model || '').slice(0, 80),
      createdAt: Date.now(),
    };
    if (!entry.topic || !entry.content) throw new Error('Tema y contenido son obligatorios.');

    this.state.entries.unshift(entry);
    if (this.state.entries.length > MAX_ENTRIES) this.state.entries.length = MAX_ENTRIES;
    await this._persist();
    return entry;
  }

  async list({ collection, limit = 20 } = {}) {
    await this.ready;
    const max = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const rows = collection
      ? this.state.entries.filter((e) => e.collection === collection)
      : this.state.entries;
    return rows.slice(0, max).map((e) => ({ ...e }));
  }

  async summary() {
    await this.ready;
    const counts = new Map(COLLECTIONS.map((name) => [name, 0]));
    for (const entry of this.state.entries) {
      counts.set(entry.collection, (counts.get(entry.collection) || 0) + 1);
    }
    const collections = COLLECTIONS.map((name) => ({
      name,
      count: counts.get(name) || 0,
      updatedAt: (this.state.entries.find((e) => e.collection === name) || {}).createdAt || null,
    }));
    return {
      total: this.state.entries.length,
      collections,
      recent: this.state.entries.slice(0, 10).map((e) => ({
        id: e.id,
        collection: e.collection,
        topic: e.topic,
        model: e.model,
        createdAt: e.createdAt,
        preview: e.content.slice(0, 220),
      })),
    };
  }

  async remove(id) {
    await this.ready;
    const before = this.state.entries.length;
    this.state.entries = this.state.entries.filter((e) => e.id !== id);
    if (this.state.entries.length === before) return false;
    await this._persist();
    return true;
  }
}

module.exports = { Knowledge, COLLECTIONS, MAX_ENTRIES, MAX_CONTENT };
