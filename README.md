# Mise — báscula asistente con Super Intelligence

**Problema.** En una repostería o cocina chica las recetas viven en papel. Para sacar varios pedidos hay que multiplicar cada receta a mano en una libreta, se olvidan temperaturas y cantidades, y el celular está lleno de harina.

**Solución.** Mise es una báscula con Super Intelligence (SI) que te tiene todo en su lugar para cocinar: pesa, descuenta inventario y te contesta la receta en voz alta, sin que toques el celular. Le dices "tengo 30 galletas y 20 brownies" y te da tandas, gramos de cada insumo, qué te falta, cuántos tuppers ocupas y en qué orden hornear. Con lo que hay en inventario te sugiere qué ofrecer esta semana y te redacta el mensaje de WhatsApp para tus clientes.

- **App en vivo:** https://mise-iota-amber.vercel.app
- **Video:** _(pendiente: YouTube)_

## Cómo funciona

```
ESP32 + celdas de carga (HX711)
   │  POST /api/scale  { deviceId, grams }
   ▼
App Next.js (Vercel) ── Supabase (recetas, inventario, lecturas)
   ├─ Voz → texto en el navegador (Web Speech API)
   ├─ POST /api/chat → Claude (claude-opus-5-5) con herramientas
   └─ Respuesta → voz (speechSynthesis) + ojitos en pantalla
```

La SI no inventa números: toda cantidad sale de una herramienta.

| Herramienta | Qué hace |
| --- | --- |
| `listar_recetas` | Recetas con rendimiento, temperatura y tiempo |
| `buscar_receta` | Ingredientes en gramos, pasos, horno y recipiente |
| `plan_tandas` | Junta pedidos: tandas completas, total por insumo, faltantes, sobrante, recipientes y orden de horno |
| `leer_bascula` | Último peso de la báscula |
| `ver_inventario` | Stock actual y lo que está bajo |
| `registrar_movimiento` | Entrada o uso de un insumo, con el peso de la báscula |
| `sugerir_oferta` | Qué alcanza a producir con el inventario, para proponer qué vender |

Código: herramientas en `src/lib/tools.ts`, matemática en `src/lib/plan.ts` (con tests), datos en `src/lib/store.ts`.

## Correrlo

Requisitos: Node 22+ y pnpm.

```bash
pnpm install
cp .env.example .env.local   # pon ANTHROPIC_API_KEY
pnpm dev                     # http://localhost:3000
pnpm test                    # tests de plan_tandas
```

Sin Supabase la app usa datos de ejemplo en memoria (`src/data/seed.json`). Para usar Supabase: corre `supabase/schema.sql` en el SQL Editor, llena `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`, y luego `pnpm seed`.

## Probarlo sin hardware

```bash
BASE=http://localhost:3000   # o la URL de Vercel

# 1. Simula la báscula: 1 kg sobre la plancha
curl -X POST $BASE/api/scale -H 'content-type: application/json' \
  -d '{"deviceId":"demo","grams":1000}'

# 2. Pídele a la SI que lo registre como harina que llegó
curl -X POST $BASE/api/chat -H 'content-type: application/json' \
  -d '{"messages":[{"role":"user","content":"Registra lo que está en la báscula como harina que acaba de llegar"}]}'

# 3. Junta pedidos
curl -X POST $BASE/api/chat -H 'content-type: application/json' \
  -d '{"messages":[{"role":"user","content":"Tengo pedido de 30 galletas y 20 brownies, ¿cuánto preparo y en cuántos tuppers?"}]}'

# 4. Ver el estado (peso, inventario, recetas)
curl $BASE/api/state
```

## API

| Método | Ruta | Body / query | Respuesta |
| --- | --- | --- | --- |
| `POST` | `/api/scale` | `{ "deviceId": "demo", "grams": 250 }` (+ header `x-device-token` si `DEVICE_TOKEN` está definido) | La lectura guardada |
| `GET` | `/api/scale?deviceId=demo` | — | Último peso |
| `POST` | `/api/chat` | `{ "messages": [{ "role": "user", "content": "..." }], "deviceId": "demo", "source": "web" \| "bascula" }` | `{ "text": "..." }`. Guarda la pregunta y la respuesta en `chat_messages`. Con `source: "bascula"` contesta en una frase |
| `GET` | `/api/state?deviceId=demo` | — | Peso, inventario, recetas y `chat: { persisted, messages }` (últimos 50, web y báscula) |
| `GET` / `POST` | `/api/recipes` | Receta: `name`, `yieldQty`, `yieldUnit`, `ovenTempC`, `ovenMinutes`, `container`, `unitsPerContainer`, `steps[]`, `ingredients[{ ingredientId, quantity }]` (en orden de pesado) | Lista / receta creada |
| `GET` / `PUT` / `DELETE` | `/api/recipes/:id` | Receta completa (PUT) | Receta / 204 (DELETE archiva) |
| `GET` / `POST` | `/api/ingredients` | `{ name, unit: "g" \| "ml" \| "pza", stockQty, minStock }` | Lista / insumo creado |
| `PATCH` | `/api/ingredients/:id` | `{ name?, unit?, minStock?, costPerUnit? }` | Insumo |
| `POST` | `/api/movements` | `{ ingredientId, type: "entrada" \| "uso" \| "merma" \| "ajuste", quantity }` o `fromScale: true` | Insumo con stock nuevo |
| `POST` | `/api/voice?deviceId=demo&format=pcm_16000` | Cuerpo = WAV grabado (`Content-Type: audio/wav`) | Audio de Mise (PCM 16 kHz o `format=mp3`); headers `X-Transcript` y `X-Reply`. Groq → Claude con tools → ElevenLabs |
| `POST` | `/api/transcribe` | form-data `audio` | `{ "text": "..." }` (Whisper en Groq) |
| `POST` | `/api/speak` | `{ "text": "..." }` | MP3 (ElevenLabs) |

### Datos (`supabase/schema.sql`)

`ingredients` (insumos con unidad, stock y mínimo) · `recipes` (rinde por tanda, horno, recipiente, pasos) · `recipe_ingredients` (cantidad por tanda y `position` = orden de pesado) · `inventory_movements` (entrada, uso, merma, ajuste; origen báscula, manual o SI) · `scale_readings` (lo que manda el ESP32) · `chat_messages` (la conversación de la web y de la báscula; para una base que ya existe corre `supabase/chat_messages.sql`) · `devices`.

## Hardware

ESP32 con módulo HX711 y celdas de carga. Cada que el peso cambia más de 2 g y se estabiliza, manda `POST /api/scale`. La pantalla de ojitos, la bocina y el micrófono viven por ahora en la app web.

**Báscula con voz** (`firmware/mise-voz`): ESP32-S3 con HX711, OLED, micrófono y bocina. Además del peso, escucha "oye Mis", le pregunta a la SI por `POST /api/chat` y contesta en voz alta. Pines y cómo compilar en su [README](firmware/mise-voz/README.md).

## A futuro

Conectar Mise por MCP a sistemas de gestión o punto de venta, usando las mismas herramientas de `src/lib/tools.ts`.

---

Hecho en el hackatón de Escuelita Maker, track SI for PyMEs, 28 nov 2026. Equipo: Fer, José y Adri.
