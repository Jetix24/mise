# Mise · báscula con voz

Firmware de la báscula completa: pesa, manda el peso a la app y contesta en voz alta cuando le dices **"oye Mis"**. Las preguntas las responde la SI de la app (`POST /api/chat`), con las mismas herramientas de recetas, inventario y báscula que usa la web.

`firmware/mise-bascula` sigue siendo la versión solo-báscula (ESP32 clásico, sin voz).

## Hardware y pines (ESP32-S3)

| Pieza | Pin del módulo | ESP32-S3 |
| --- | --- | --- |
| HX711 | DT / SCK | GPIO 10 / 11 |
| HX711 | VCC / GND | 3V3 / GND |
| Celda de carga | rojo, negro, blanco, verde | E+, E−, A−, A+ del HX711 |
| OLED SSD1306 128×64 (I2C) | SDA / SCL (a veces dice SCK) | GPIO 8 / 9 |
| OLED | VCC / GND | 3V3 / GND |
| Micrófono INMP441 | SCK / WS / SD | GPIO 15 / 16 / 17 |
| Micrófono | L/R, VDD, GND | GND, 3V3, GND |
| Amplificador MAX98357A | BCLK / LRC / DIN | GPIO 4 / 5 / 6 |
| Amplificador | VIN / GND | **5V** / GND |

Mapa con dibujo: https://abri.lat/bascula

## Compilar

- Placa **ESP32S3 Dev Module**, **PSRAM: OPI PSRAM** (la grabación vive en la PSRAM), **USB CDC On Boot: Disabled** si la conectas por el puerto del chip USB-serie.
- Librerías: **HX711** (Bogdan Necula), **Adafruit SSD1306**, **ArduinoJson**.
- Copia `secrets.example.h` como `secrets.h` y llénalo.
- `API_BASE` y `DEVICE_ID` (`demo`) están arriba del `.ino`.

## Primera vez

1. Con el plato vacío, súbelo: hace tara y guarda ese cero en la placa.
2. Monitor Serie a 115200 con "Nueva línea". Pon un peso conocido y manda `c 382` (una lata de 355 mL llena pesa ~382 g).
3. La calibración y el cero quedan guardados: si se reinicia con algo encima, lo sigue pesando bien.

## Cómo escucha

Sin botón y sin detector de palabra en la placa: cuando el volumen pasa de `MIN_LEVEL` (6000), graba hasta 4 s y lo transcribe con Groq. Si el texto trae "oye Mis" (Whisper lo escribe como *mis, miss, mío, mía, mice*…), lo que sigue es la orden.

- En un lugar ruidoso, háblale a 15–20 cm. Con `v` ves el nivel del ruido contra el umbral.
- La pista (`prompt`) de Whisper está vacía a propósito: con ruido, Whisper la repite tal cual y la báscula se activaría sola.
- "pon la tara" y "¿cuánto pesa?" se contestan en la placa (rápido y sin gastar la SI). Todo lo demás va a `/api/chat` con el historial de la conversación (se reinicia tras 3 min sin hablar).
- Las respuestas se dicen con ElevenLabs desde la placa: cuida los créditos, las respuestas largas gastan más.
