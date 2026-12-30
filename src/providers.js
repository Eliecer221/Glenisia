// Proveedores reales compatibles con la API de OpenAI (chat/completions).
// El usuario aporta su clave; la app nunca incluye claves de terceros.
const PROVIDERS = [
  {
    id: 'groq',
    label: 'Groq Cloud',
    baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
    models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
    keyHint: 'gsk_...',
    free: 'Plan gratuito con límite por minuto',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
    models: ['meta-llama/llama-3.3-70b-instruct:free', 'deepseek/deepseek-chat-v3-0324:free'],
    keyHint: 'sk-or-v1-...',
    free: 'Modelos con sufijo :free',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    models: ['gemini-2.0-flash', 'gemini-1.5-flash'],
    keyHint: 'AIza...',
    free: 'Nivel gratuito de Gemini',
  },
  {
    id: 'huggingface',
    label: 'Hugging Face',
    baseUrl: 'https://router.huggingface.co/v1/chat/completions',
    models: ['meta-llama/Llama-3.3-70B-Instruct', 'Qwen/Qwen2.5-72B-Instruct'],
    keyHint: 'hf_...',
    free: 'Créditos gratuitos mensuales',
  },
  {
    id: 'together',
    label: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1/chat/completions',
    models: ['meta-llama/Llama-3.3-70B-Instruct-Turbo', 'Qwen/Qwen2.5-72B-Instruct-Turbo'],
    keyHint: 'tgp_v1_...',
    free: 'Crédito de prueba',
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    baseUrl: 'https://api.cerebras.ai/v1/chat/completions',
    models: ['llama-3.3-70b'],
    keyHint: 'csk-...',
    free: 'Nivel gratuito con límite por minuto',
  },
  {
    id: 'ollama',
    label: 'Ollama local',
    baseUrl: 'http://localhost:11434/v1/chat/completions',
    models: ['llama3.2', 'qwen2.5'],
    keyHint: 'sin clave',
    free: '100% local, requiere Ollama en tu máquina',
  },
  {
    id: 'public',
    label: 'Gratis público',
    baseUrl: 'https://text.pollinations.ai/openai',
    models: ['openai'],
    keyHint: 'sin clave',
    free: '1 respuesta cada 45 s, sin registro',
  },
];

function listProviders() {
  return PROVIDERS.map(({ id, label, baseUrl, models, keyHint, free }) => ({
    id,
    label,
    baseUrl,
    models,
    keyHint,
    free,
  }));
}

function getProvider(id) {
  return PROVIDERS.find((p) => p.id === id) || null;
}

module.exports = { PROVIDERS, listProviders, getProvider };
