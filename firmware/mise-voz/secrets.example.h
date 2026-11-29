// Copia este archivo como secrets.h (no se sube a GitHub) y llénalo.
#pragma once

// WiFi de 2.4 GHz. Con hotspot de iPhone: prende "Maximizar compatibilidad"
// y deja abierta la pantalla del hotspot hasta que la báscula se conecte.
#define WIFI_SSID "nombre-de-tu-wifi"
#define WIFI_PASS "contrasena-del-wifi"

// Groq (console.groq.com › API Keys): voz → texto, para detectar "oye Mis"
#define GROQ_KEY "gsk_..."

// ElevenLabs (elevenlabs.io › Developers › API Keys): texto → voz.
// La llave necesita el permiso "Text to Speech".
#define ELEVEN_KEY "sk_..."
#define VOICE_ID "EXAVITQu4vr4xnSDxMaL"

// Solo si la app tiene DEVICE_TOKEN configurado en Vercel
// #define DEVICE_TOKEN ""
