# Glenis IA — notas del repositorio

Asistente conversacional en Node/Express con streaming SSE, sin framework de frontend.

## Comandos

```bash
npm install
npm start          # PORT=12000 por defecto en producción (Render usa $PORT)
npm test           # node --test (20 pruebas)
```

## Estructura

| Ruta | Contenido |
| --- | --- |
| `src/app.js` | Rutas HTTP, CSP, límites de uso, caché del shell |
| `src/llm.js` | Conexión compatible OpenAI, reintentos y errores tipados |
| `src/prompts.js` | Identidad y los 4 modos de respuesta |
| `src/memory.js` | Memoria por sesión con TTL |
| `src/knowledge.js` | GlenisDB: base propia persistida en `data/knowledge.json` |
| `src/orbit.js` | Simulador orbital: Kepler, vis-viva, eclipse, pasos |
| `src/providers.js` | Catálogo de proveedores compatibles OpenAI (sin claves) |
| `src/repo.js` | Lectura pública de GitHub: rama, commits y PRs abiertas |
| `public/index.html` | Chat: streaming, modos, paneles (agente, satélites, aprender) |
| `public/consola.html` | Consola interactiva: expresión, voz, motores, prueba en vivo |
| `public/voz.js` | Dictado (`SpeechRecognition`) y lectura (`speechSynthesis`) compartidos |
| `public/consola.js` | Emociones SVG, micrófono, cámara, `/api/check` y llamada real al motor |
| `public/styles.css` | Tokens Material 3 verde, claro y oscuro |

## Reglas del proyecto

- Nada de funcionalidades ficticias: si algo es simulación se etiqueta (`SIMULACIÓN`) y se explica en `Acerca de`.
- El proveedor público (`text.pollinations.ai`) tiene límite de 1 respuesta/45 s por IP: la app usa **modo directo** desde el navegador (`/api/config`) y cae al proxy del servidor si falla.
- Los estáticos HTML/JS/CSS se sirven con `Cache-Control: no-cache`, pero eso no basta para navegadores con la copia vieja: el shell se genera en `/` y `/index.html` sustituyendo `__ASSET_VERSION__` por un hash de `app.js` y `styles.css`. Si tocas el HTML, mantén esos marcadores.
- La cuota anónima de GitHub y del proveedor público es por IP, y los datacenter de Render la comparten: cuando el servidor recibe `rate_limited`, el panel del agente consulta `api.github.com` desde el navegador con la IP del visitante (CSP `connect-src` incluye ese host solo para lecturas).
- Micrófono y voz son APIs del navegador: no hay servicio propio ni grabación. `SpeechRecognition` no existe en Firefox y el dictado de Chrome exige internet.
- El dictado tiene dos caminos: `SpeechRecognition` (sin clave, solo Chrome/Edge, depende de Google) y grabación + `/api/transcribe` con Whisper del proveedor (necesita clave). Si el primero falla, `consola.js` cae al segundo automáticamente y lo dice en pantalla.
- `/api/chat` y `/api/transcribe` usan un parser JSON de 9 MB; el resto de rutas mantienen 32 kB. Si añades una ruta que recibe multimedia, móntale su propio parser antes del global.
- La muestra de voz se sube con `#voice-pick` (botón real que hace `.click()` sobre `#voice-file`), no con un `<label for>`: ese patrón no abre el selector en varios navegadores móviles. El `accept` lista extensiones porque Android entrega archivos sin MIME.
- `media-src` de la CSP debe incluir `data:`; sin eso Chrome asigna la muestra pero no la reproduce.
- La muestra de voz vive en IndexedDB (`glenis-voice`/`samples`/`reference`) como Blob, hasta 60 MB: es audio local, nunca se sube. `localStorage` solo se lee para migrar muestras antiguas en base64 (tope 5 MB). Se reproduce con `URL.createObjectURL` y `media-src` debe incluir `blob:` y `data:`.
- Los botones móviles (`#m-mic`, `#m-cam`, `#m-spk`) son la misma lógica que los de escritorio; si añades un control nuevo, sincroniza su `aria-pressed` en ambos.
- La cámara usa `getUserMedia` y necesita HTTPS. El fotograma solo sale si el usuario pulsa «Analizar imagen», y solo hacia el motor elegido.
- El modelo público `openai` **no** acepta imágenes (400 «This model does not support image input»): la visión exige clave propia con modelo multimodal, por eso `src/providers.js` marca `vision`.
- La consola y el chat comparten `glenis.provider` en `localStorage`: cambiar el motor en una página cambia la otra. La consola guarda además `glenis.emotion`.
- `/?panel=orbit|aprender|agent` abre el panel al cargar; si añades paneles nuevos, amplía ese mapa en `public/app.js`.
- El agente nunca escribe en el repositorio: propone un diff y el usuario lo aplica. Fusionar exigiría exponer un token con escritura en el navegador, y eso no se hace.
- Persistencia: `GLENIS_DATA_DIR` para el JSON de GlenisDB (en Render gratis el disco es efímero).
