require('dotenv').config();

const { createApp } = require('./src/app');
const { providerInfo } = require('./src/llm');

const PORT = Number(process.env.PORT) || 10000;
const app = createApp();

const server = app.listen(PORT, '0.0.0.0', () => {
  const info = providerInfo();
  console.log(`Glenis IA escuchando en http://0.0.0.0:${PORT}`);
  console.log(`Proveedor: ${info.label} | modelo: ${info.model} | auth: ${info.authenticated ? 'sí' : 'no'}`);
});

function shutdown(signal) {
  console.log(`\n${signal} recibido, cerrando...`);
  server.close(() => {
    app.locals.memory?.stop?.();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
