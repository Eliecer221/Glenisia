class Memory {
  constructor({ ttlMs = 2 * 60 * 60 * 1000, maxMessages = 40, maxSessions = 2000 } = {}) {
    this.ttlMs = ttlMs;
    this.maxMessages = maxMessages;
    this.maxSessions = maxSessions;
    this.sessions = new Map();
    this.timer = setInterval(() => this.sweep(), 60 * 1000);
    this.timer.unref();
  }

  sweep(now = Date.now()) {
    for (const [id, entry] of this.sessions) {
      if (now - entry.updatedAt > this.ttlMs) this.sessions.delete(id);
    }
  }

  history(sessionId) {
    const entry = this.sessions.get(sessionId);
    if (!entry) return [];
    if (Date.now() - entry.updatedAt > this.ttlMs) {
      this.sessions.delete(sessionId);
      return [];
    }
    return entry.messages.map((m) => ({ ...m }));
  }

  append(sessionId, role, content) {
    const entry = this.sessions.get(sessionId) || { messages: [], updatedAt: Date.now() };
    entry.messages.push({ role, content });
    if (entry.messages.length > this.maxMessages) {
      entry.messages = entry.messages.slice(-this.maxMessages);
    }
    entry.updatedAt = Date.now();
    this.sessions.delete(sessionId);
    this.sessions.set(sessionId, entry);
    while (this.sessions.size > this.maxSessions) {
      this.sessions.delete(this.sessions.keys().next().value);
    }
  }

  reset(sessionId) {
    return this.sessions.delete(sessionId);
  }

  get size() {
    return this.sessions.size;
  }

  stop() {
    clearInterval(this.timer);
  }
}

module.exports = { Memory };
