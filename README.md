# Glenis IA

Asistente de inteligencia artificial real, con respuesta en streaming, memoria de conversación, voz y modo código. Listo para desplegar en Render.

![estado](https://img.shields.io/badge/estado-operativo-34d399?style=flat-square)
![node](https://img.shields.io/badge/node-%3E%3D20-5eead4?style=flat-square)
![tests](https://img.shields.io/badge/tests-11%20passing-60a5fa?style=flat-square)

## Consola interactiva (`/consola.html`)

Página aparte, con el mismo sistema de diseño, para probar el motor sin escribir en el chat:

| Zona | Qué hace de verdad |
| --- | --- |
| Expresión facial | Seis emociones dibujadas en SVG; el tono elegido se envía en el prompt de cada mensaje |
| Voz | `speechSynthesis` del navegador lee la respuesta; el botón recuerda el estado en `localStorage` |
| Micrófono | `SpeechRecognition` dicta en el campo y envía; «Manos libres» vuelve a escuchar tras cada respuesta |
| Cámara | `getUserMedia` muestra el vídeo solo en tu navegador; «Analizar imagen» manda un fotograma JPEG al motor |
| Dictado con clave | Graba con `MediaRecorder` y transcribe con `POST /api/transcribe` → Whisper del proveedor elegido (Groq, OpenAI, Together). Necesita tu clave; Groq la da gratis |
| Voz de referencia | Barra «Voz de referencia asignada»: reproduce la muestra del sistema o el audio que asignes (mp3, wav, ogg, m4a, opus, webm, flac; hasta 60 MB; se guarda en IndexedDB). Se sube con el botón **Asignar archivo** o arrastrando el audio sobre la tarjeta |
| Motores | Los ocho proveedores salen de `/api/providers`; al elegir uno se rellenan endpoint y modelos |
| Guardar y probar | Llama a `/api/check`, que hace una petición real y devuelve modelo, muestra y latencia |
| Prueba en vivo | Pregunta al motor activo y mide la latencia en el navegador (directo si no hay clave, proxy si la hay) |
| Telemetría | `/api/status`: estado, sesiones del servidor y tiempo en línea |
| Backend | Lista de rutas reales de esta app con botón de copiar |

La expresión es una ilustración: la cámara muestra tu vídeo, no analiza tu cara ni identifica personas.

### Dictado, voz y cámara: qué necesita cada cosa

| Función | Requisito real |
| --- | --- |
| Dictado (`SpeechRecognition`) | Chrome/Edge/Safari y permiso de micrófono; Chrome manda el audio a su servicio, así que necesita internet |
| Lectura (`speechSynthesis`) | Voces del sistema; si el navegador no las expone el botón queda deshabilitado |
| Cámara (`getUserMedia`) | HTTPS (o `localhost`) y permiso; el vídeo no sale del navegador |
| Taller de auto-desarrollo | Pestaña `/desarrollo.html`: describe un objetivo, recibe archivos completos con sus tests, copia o descarga cada bloque y guárdalo como propuesta revisable |
| Voz natural gratis | Consola: motor TTS de Gemini con tu clave gratuita, 8 voces (`Kore`, `Puck`, `Charon`, `Fenrir`, `Aoede`, `Leda`, `Orus`, `Zephyr`); el servidor convierte el PCM a WAV y el navegador solo reproduce |
| Mi voz clonada | Panel con clave de ElevenLabs: crea una voz desde tu muestra y lee las respuestas con ese timbre. La clave y el audio van del navegador a ElevenLabs a través del servidor, que no los almacena |
| Muestra de voz propia | Un archivo de audio que elijas, hasta 60 MB (IndexedDB del navegador); nunca se sube al servidor |
| Dictado sin clave | Solo Chrome/Edge: usa el reconocimiento del navegador, que depende del servicio de Google. Si el navegador no lo ofrece o lo bloquea, la consola graba el audio y te pide la clave para transcribirlo |
| Visión (fotograma al motor) | Un modelo multimodal con tu clave: Groq `meta-llama/llama-4-scout-17b-16e-instruct`, OpenRouter `qwen/qwen2.5-vl-72b-instruct:free` o Gemini Flash. El modelo público `openai` responde 400 «This model does not support image input» |

El servidor valida la imagen (`src/validate.js`): solo `data:image/jpeg` o `png` en base64 y hasta 2,5 MB; una URL externa se rechaza.

## Qué es real y qué no

| Función | Estado |
| --- | --- |
| Chat con un modelo de lenguaje real (streaming SSE) | Implementado |
| Memoria del hilo por sesión (servidor + navegador) | Implementado |
| Consola con expresión facial, voz y prueba por proveedor | Implementado (`/consola.html`) |
| Rostro con cámara o reconocimiento de emociones reales | No existe: la expresión es una ilustración SVG |
| Voz neuronal propia | No: usa `speechSynthesis` del navegador |
| Modos Asistente / Código / Creativo / Preciso | Implementado |
| Dictado por voz y lectura en voz alta (Web Speech API) | Implementado |
| Copiar bloques de código, exportar conversación en Markdown | Implementado |
| Tema claro y oscuro con la paleta Material 3 verde | Implementado |
| Endpoints `/healthz`, `/api/status`, `/api/chat`, `/api/check`, `/api/reset`, `/api/history` | Implementado |
| Límites de uso, validación de entrada, cabeceras de seguridad | Implementado |
| Clave propia (BYOK) para OpenAI, Groq, OpenRouter, Abliteration y otros compatibles | Implementado |
| Modo directo: el navegador llama al proveedor público con la IP del visitante | Implementado |
| Satélites, armas, “modo dios”, auto-replicación, intrusión en sistemas | **No existe**: era ficción del texto original y sería ilegal |

Glenis IA es un asistente conversacional y de programación. No controla satélites, armas, cámaras ajenas ni sistemas de terceros, y no ejecuta acciones ofensivas.

## Requisitos

- Node.js 20 o superior
- npm

## Instalación y uso local

```bash
npm install
cp .env.example .env      # opcional: configura tu proveedor
npm start                 # http://localhost:10000
```

Desarrollo con recarga:

```bash
npm run dev
```

Pruebas (11 casos, incluye streaming real opcional):

```bash
npm test
GLENIS_LIVE_TEST=1 npm test   # añade 2 pruebas contra el proveedor real
```

## Configuración

Sin configuración, la app usa un endpoint público compatible con OpenAI y sin clave, limitado a **1 respuesta cada 45 s**. En ese modo la petición sale del navegador (**modo directo**, `GET /api/config` entrega el prompt del modo) para que el límite cuente por visitante y no por la IP del servidor; si el navegador no puede (CORS, red), cae automáticamente al proxy del servidor. Para uso real abre **Ajustes** en la interfaz y pega tu URL base, modelo y clave: se guardan solo en tu navegador y el servidor las reenvía al proveedor en cada petición, sin almacenarlas.

También puedes fijar el proveedor del servidor con variables de entorno:

| Variable | Por defecto | Descripción |
| --- | --- | --- |
| `PORT` | `10000` | Puerto HTTP (Render lo inyecta) |
| `GLENIS_BASE_URL` | `https://text.pollinations.ai/openai` | URL base compatible con OpenAI |
| `GLENIS_MODEL` | `openai` | Modelo por defecto |
| `GLENIS_API_KEY` | vacío | Clave del proveedor (opcional) |
| `GLENIS_PROVIDER_LABEL` | `Glenis Cloud (público)` | Nombre visible del proveedor |
| `GLENIS_TIMEOUT_MS` | `120000` | Tiempo máximo por petición al proveedor |

Ejemplo con Groq:

```bash
GLENIS_BASE_URL=https://api.groq.com/openai/v1
GLENIS_MODEL=llama-3.3-70b-versatile
GLENIS_API_KEY=tu_clave
```

## API

| Método | Ruta | Descripción |
| --- | --- | --- |
| GET | `/healthz` | Comprobación de salud (usada por Render) |
| GET | `/api/status` | Versión, uptime, proveedor, sesiones, métricas y memoria del proceso |
| POST | `/api/chat` | `{ sessionId, message, mode, stream }` → SSE (`meta`, `delta`, `done`, `error`) o JSON |
| POST | `/api/check` | Valida la configuración del proveedor devuelta en cabeceras |
| POST | `/api/reset` | Borra la memoria de una sesión |
| GET | `/api/history?sessionId=` | Historial guardado en el servidor |

Clave propia por petición (el navegador la envía y el servidor solo la reenvía):

```bash
curl -N http://localhost:10000/api/chat \
  -H 'Content-Type: application/json' \
  -H 'x-glenis-base: https://api.openai.com/v1' \
  -H 'x-glenis-model: gpt-4o-mini' \
  -H 'x-glenis-key: sk-...' \
  -d '{"sessionId":"demo12345678","message":"Hola, ¿quién eres?","stream":true}'
```

Solo se permiten hosts de una lista blanca, para que el servidor no pueda usarse como proxy abierto (SSRF).

## Despliegue en Render

El repositorio incluye `render.yaml`:

```bash
# 1. Sube el código a GitHub
# 2. En Render: New + > Blueprint > selecciona este repositorio
#    o connecta el servicio existente a la rama main
```

Parámetros del servicio:

- Runtime: Node
- Build: `npm install --omit=dev`
- Start: `node server.js`
- Health check: `/healthz`

También funciona en cualquier plataforma que ejecute `npm start`.

## Estructura

```
server.js            arranque y cierre ordenado
src/app.js           rutas, seguridad, rate limit, SSE
src/llm.js           proveedor compatible OpenAI, BYOK, errores tipados, reintentos
src/memory.js        memoria por sesión con TTL y límites
src/prompts.js       identidad y modos de respuesta
src/validate.js      validación de entrada
public/              interfaz (HTML, CSS y JS sin dependencias)
test/api.test.js     pruebas de API y memoria
```

## Diseño

Sistema visual basado en Material 3 con paleta verde, en `public/styles.css`:

| Token | Oscuro | Claro |
| --- | --- | --- |
| Fondo | `#0F1510` | `#F6FBF2` |
| Superficie baja | `#181D17` | `#F0F5EC` |
| Primario | `#79DB8D` | `#00652C` |
| Contenedor primario | `#15803D` | `#15803D` |
| Secundario | `#4EDEA3` | `#006C49` |
| Acento | `#10B981` | `#10B981` |
| Error | `#FFB4AB` | `#BA1A1A` |

Tipografías: **Space Grotesk** (títulos), **DM Sans** (texto), **IBM Plex Mono** (código y metadatos). Radios 6/12/16/24 px, transiciones de 120 a 280 ms con `cubic-bezier(0.2, 0, 0, 1)`. El botón **Modo claro / Modo oscuro** guarda la preferencia en el navegador; sin preferencia se respeta la del sistema.

La CSP permite `fonts.googleapis.com` y `fonts.gstatic.com` para esas tipografías; el resto sigue restringido a `'self'`.

## Seguridad

- Sin claves en el repositorio; `.env` está ignorado.
- Helmet con CSP estricta, `X-Frame-Options` y `nosniff`.
- Límite de cuerpo 32 kB, mensaje máximo 8.000 caracteres.
- Rate limit: 30 mensajes/minuto y 120 peticiones/minuto por IP.
- Lista blanca de hosts para claves propias; solo HTTPS.
- Markdown renderizado con escape previo: no se inyecta HTML del modelo.

## Licencia

MIT.

## Auto-desarrollo (GlenisDB)

El botón **Aprender** abre el motor de auto-desarrollo:

1. Escribes un tema y Glenis pide al modelo una síntesis estructurada (resumen, puntos clave, riesgos, qué falta por comprobar).
2. El resultado se guarda en la base de datos propia del servidor (`data/knowledge.json`, colección `investigaciones_ia`), con el tema, el modelo usado y la fecha.
3. La lista muestra los registros reales con su contenido y permite borrarlos.

Endpoints:

| Método | Ruta | Uso |
| --- | --- | --- |
| GET | `/api/knowledge` | Totales por colección y últimos registros |
| GET | `/api/knowledge/entries?limit=10` | Registros completos |
| POST | `/api/knowledge` | Guarda `{topic, content, model, collection?}` |
| DELETE | `/api/knowledge/:id` | Borra un registro |

Límites y honestidad: máximo 500 registros (los más antiguos se descartan), 20 000 caracteres por entrada y validación de longitud en el servidor. El texto lo genera la IA, así que la interfaz lo etiqueta como borrador a verificar: no es una fuente y no se presenta como conocimiento comprobado. En el plan gratuito de Render el disco es efímero, por lo que la base se reinicia con cada despliegue; para conservarla, define `GLENIS_DATA_DIR` sobre un disco persistente.

## Constelación orbital (simulador)

El botón **Satélites** abre un simulador orbital con física real, no una animación:

- Propagación de Kepler de dos cuerpos con elementos orbitales (a, e, i, RAAN, argumento del perigeo, anomalía media) y ecuación de Kepler resuelta por Newton.
- Velocidad por la ecuación vis-viva y periodo por la tercera ley de Kepler: a 550 km da **7.586 km/s** y **95.6 min**, los valores reales de una órbita LEO.
- Subpunto (latitud/longitud) rotando el vector ECI a ECEF con el tiempo sidéreo de Greenwich.
- Eclipse solar con un modelo cilíndrico y vector Sol de baja precisión; fracción de órbita en sombra y ángulo beta.
- Predicción del próximo paso sobre la estación de Caracas (elevación > 10°, muestreo cada 20 s, 12 h de horizonte).

| Método | Ruta | Uso |
| --- | --- | --- |
| GET | `/api/orbit` | Constelación con estado actual y registro |
| POST | `/api/orbit/deploy` | Crea un satélite (altitud 300–2000 km, inclinación 0–180°) |
| POST | `/api/orbit/command` | `TELEMETRY_SYNC`, `ORBIT_CALIBRATION`, `PASS_WINDOW`, `POWER_ANALYSIS` |
| DELETE | `/api/orbit/:id` | Quita un satélite |

Límites explícitos: máximo 8 satélites en memoria (se reinician con el servicio) y una lista blanca de acciones. Cualquier otra orden se rechaza con `403` y queda registrada: **no existe canal hacia satélites ni hardware real**, y la interfaz lo dice en cada tarjeta con la etiqueta `SIMULACIÓN`.

## Motores de IA en la nube (BYOK)

Ajustes muestra los proveedores compatibles con la API de OpenAI. Un clic rellena URL y modelo:

| Proveedor | Endpoint | Modelos por defecto |
| --- | --- | --- |
| Groq Cloud | `api.groq.com/openai/v1/chat/completions` | `llama-3.3-70b-versatile`, `llama-3.1-8b-instant` |
| OpenRouter | `openrouter.ai/api/v1/chat/completions` | `meta-llama/llama-3.3-70b-instruct:free`, `deepseek/deepseek-chat-v3-0324:free` |
| Google Gemini | `generativelanguage.googleapis.com/v1beta/openai/...` | `gemini-2.0-flash`, `gemini-1.5-flash` |
| Hugging Face | `router.huggingface.co/v1/chat/completions` | `meta-llama/Llama-3.3-70B-Instruct` |
| Together AI | `api.together.xyz/v1/chat/completions` | `meta-llama/Llama-3.3-70B-Instruct-Turbo` |
| Cerebras | `api.cerebras.ai/v1/chat/completions` | `llama-3.3-70b` |
| Ollama local | `http://localhost:11434/v1/chat/completions` | `llama3.2`, `qwen2.5` |
| Gratis público | `text.pollinations.ai/openai` | `openai` (1 respuesta / 45 s) |

`GET /api/providers` devuelve esta lista (sin claves). La clave se guarda solo en `localStorage` y viaja en cabeceras `x-glenis-*` hasta el servidor, que la usa y no la registra. El servidor mantiene una lista blanca de hosts y solo acepta `http://` en `localhost`, para que nadie use la app como proxy hacia una IP interna. «Probar conexión» hace una llamada real y muestra modelo, latencia y muestra de respuesta.

## Agente de ingeniería (solo lectura sobre el repositorio)

El botón **Agente** consulta la API pública de GitHub y muestra datos reales:

- `GET /api/repo?name=propietario/repositorio` → repositorio, rama por defecto, últimos 5 commits y pull requests abiertas (caché de 60 s; `GITHUB_TOKEN` opcional en el servidor para más cuota).

Antes de pedir la propuesta, el panel busca en el árbol del repositorio los archivos que menciona la tarea (por ejemplo «orbit.js»), descarga hasta dos y los mete en el prompt, así el diff apunta a código real y no a un proyecto imaginario. La línea `> contexto:` del registro muestra qué archivos entraron.

Con la tarea escrita, el modelo devuelve diagnóstico, parche en formato diff, pruebas y riesgos. La propuesta se puede copiar o guardar en GlenisDB (`propuestas_codigo`).

Alcance explícito: **no escribe en el repositorio, no crea ramas ni fusiona pull requests**. Fusionar requiere credenciales con permiso de escritura y eso no se expone en el navegador; la interfaz no simula esa acción.
