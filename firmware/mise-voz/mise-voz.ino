// Mise · báscula con voz (ESP32-S3 + HX711 + OLED + micrófono + bocina)
// Pesa, manda el peso a la app (POST /api/scale) y escucha "oye Mis": lo que le digas
// después se lo pregunta a la SI de la app (POST /api/chat) y contesta por la bocina.
//
// Palabra de activación, sin botón:
//   la placa escucha siempre; cuando alguien habla cerca (sube el volumen), graba la frase
//   y la transcribe con Groq Whisper. Si encuentra "oye Mis", contesta; si no, la ignora.
//   Se dice de corrido: "oye Mis, ¿cuánto pesa?". Si solo dices "oye Mis", pregunta "¿dime?"
//   y lo siguiente que digas cuenta como orden. Después de cada respuesta de la SI hay 8 s
//   para seguir sin decir "oye Mis" ("listo", "siguiente").
//   Se resuelven en la placa, sin la SI: "pon la tara" y "¿cuánto pesa?".
//
// Placa: ESP32S3 Dev Module, PSRAM: OPI PSRAM, USB CDC On Boot: Disabled
// Librerías: HX711 (Bogdan Necula), Adafruit SSD1306, ArduinoJson (Benoit Blanchon)
// secrets.h junto al .ino (copia secrets.example.h): WIFI_SSID, WIFI_PASS, GROQ_KEY, ELEVEN_KEY, VOICE_ID
//
// Monitor Serie (115200, Nueva línea):
//   t        -> tara
//   c 382    -> calibra con un peso conocido sobre el plato (se guarda en la placa)
//   r        -> lectura cruda del HX711
//   v        -> medidor de volumen del micrófono, para ajustar MIN_LEVEL
//   d texto  -> prueba sin hablar: como si hubieras dicho "texto" (p. ej. "d oye mis, qué recetas tengo")
//   i / I    -> busca la OLED en el bus I2C / en todos los pares de pines libres

#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <HX711.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <ESP_I2S.h>
#include "secrets.h"

// ---------- Pines ----------
const int HX_DT = 10, HX_SCK = 11;
const int OLED_SDA = 8, OLED_SCL = 9, OLED_ADDR = 0x3C;
const int AMP_BCLK = 4, AMP_LRC = 5, AMP_DIN = 6;    // del curso
const int MIC_SCK = 15, MIC_WS = 16, MIC_SD = 17;    // del curso

// ---------- Ajustes ----------
const int SAMPLE_RATE = 16000;
const int FRAME = 320;              // 20 ms de audio por vuelta
int MIN_LEVEL = 6000;               // volumen mínimo para que cuente como voz (ajústalo con "v").
                                    // En el hackathon: ruido 800-4000, voz a 30 cm 10000-15000
const float TRIG_RATIO = 3.0;       // la voz tiene que ser 3 veces más fuerte que el ruido de fondo
const int TRIG_FRAMES = 3;          // 60 ms seguidos de voz para empezar a grabar
const int END_SILENCE_FRAMES = 40;  // 0.8 s de silencio = terminó la frase
const int PREROLL = SAMPLE_RATE * 4 / 10;      // guarda 0.4 s de antes, para no cortar el "oye"
const int MAX_SAMPLES = SAMPLE_RATE * 4;       // frase de 4 s máximo ("oye Mis, ¿cuánto pesa?" dura ~2 s)
const int MIN_SPEECH_SAMPLES = SAMPLE_RATE * 4 / 10;  // menos de 0.4 s de voz = ruido
const unsigned long FOLLOW_MS = 8000;          // después de "¿dime?", cuánto tiempo tienes para EMPEZAR a hablar
const float VOICE_GAIN = 0.8;

// ---------- Plataforma de Pablo (Mise) ----------
const char* API_BASE = "https://mise-iota-amber.vercel.app";
const char* DEVICE_ID = "demo";          // el mismo que usa la pantalla de la app
const float SEND_CHANGE_G = 5.0;         // manda el peso si cambió al menos esto (con menos, la SI
                                         // ve el número bailar y se pone a explicarlo)
const unsigned long HEARTBEAT_MS = 20000; // y cada 20 s aunque no cambie, para que la app la vea conectada
const unsigned long HISTORY_RESET_MS = 180000;  // 3 min sin hablar = conversación nueva
const int MAX_HISTORY = 10;
const int TONE_VOLUME = 3000;

const float STABLE_G = 1.0;
const int STABLE_MS = 600;
const float ZERO_BAND_G = 20.0;
const float PLACED_G = 2.0;

// ---------- Báscula (paso 1) ----------
HX711 scale;
Adafruit_SSD1306 display(128, 64, &Wire, -1);
Preferences prefs;
float factor = 1.0, grams = 0, lastGrams = 0, peakGrams = 0;
unsigned long stableSince = 0, lastReady = 0, lastOffsetSave = 0;
bool stable = false, plateEmpty = true;

void saveOffset() { prefs.putLong("offset", scale.get_offset()); lastOffsetSave = millis(); }

// ---------- Estado de la voz ----------
enum VoiceState { IDLE, RECORDING, THINKING, SPEAKING };
VoiceState vstate = IDLE;
const char* STATE_TEXT[] = {"di: oye Mis", "escuchando...", "pensando...", "hablando..."};
bool showLevel = false;
float lastSentGrams = -9999;
unsigned long lastSendAt = 0;
String histRole[MAX_HISTORY], histText[MAX_HISTORY];
int histCount = 0;
unsigned long lastChatAt = 0;
unsigned long followUntil = 0;

I2SClass amp, mic;
int16_t preroll[PREROLL];
int prerollPos = 0;
float noiseFloor = 200;
int loudFrames = 0, silentFrames = 0;

// Sin pista (prompt) para Whisper: con ruido la repite tal cual ("Cocina, báscula, gramos.")
// y si dijera "Mis" la báscula se activaría sola.
// La grabación vive en la PSRAM, ya armada como el cuerpo del POST a Groq:
// [encabezado multipart][WAV 44 bytes][audio][cierre multipart]
const char* BOUNDARY = "----esp32audio";
String bodyHead, bodyTail;
uint8_t* body = nullptr;
int16_t* rec = nullptr;   // apunta al audio dentro de body
int recLen = 0, speechSamples = 0;
unsigned long recStartMs = 0;   // cuándo empezó la frase (para la ventana del "¿dime?")

void draw() {
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(3);
  display.setCursor(0, 8);
  char buf[12];
  snprintf(buf, sizeof(buf), "%.0f", fabs(grams) < 0.5 ? 0.0 : grams);
  display.print(buf);
  display.setTextSize(2);
  display.print(" g");
  display.setTextSize(1);
  display.setCursor(0, 44);
  display.print(WiFi.status() == WL_CONNECTED ? STATE_TEXT[vstate] : "sin WiFi");
  display.setCursor(0, 56);
  display.print(stable ? "estable" : "...");
  display.display();
}

void setState(int s) { vstate = (VoiceState)s; draw(); }  // int: el IDE de Arduino se confunde con el enum

// ---------- Bocina ----------
void playTone(float freq, int ms) {
  int total = SAMPLE_RATE * ms / 1000;
  float phase = 0, step = 2 * PI * freq / SAMPLE_RATE;
  int16_t out[256];
  for (int k = 0; k < total;) {
    int n = 0;
    for (; n < 256 && k < total; n += 2, k++) {
      float env = min(1.0f, min((float)k, (float)(total - 1 - k)) / (SAMPLE_RATE * 0.005f));
      int16_t s = (int16_t)(sin(phase) * TONE_VOLUME * env);
      phase += step;
      out[n] = s; out[n + 1] = s;
    }
    amp.write((uint8_t*)out, n * sizeof(int16_t));
  }
}

class Speaker : public Stream {
 public:
  size_t write(uint8_t b) override { return write(&b, 1); }
  size_t write(const uint8_t* data, size_t len) override {
    int16_t out[256]; int n = 0;
    for (size_t i = 0; i < len; i++) {
      if (!haveHalf) { half = data[i]; haveHalf = true; continue; }
      haveHalf = false;
      int16_t s = (int16_t)((int16_t)(half | (data[i] << 8)) * VOICE_GAIN);
      out[n++] = s; out[n++] = s;
      if (n == 256) { amp.write((uint8_t*)out, sizeof(out)); n = 0; }
    }
    if (n > 0) amp.write((uint8_t*)out, n * sizeof(int16_t));
    return len;
  }
  int available() override { return 0; }
  int read() override { return -1; }
  int peek() override { return -1; }
  void flush() override {}
  void reset() { haveHalf = false; }
 private:
  uint8_t half = 0; bool haveHalf = false;
};
Speaker speaker;

void say(const String& text) {
  Serial.println("Dice: " + text);
  if (WiFi.status() != WL_CONNECTED) { playTone(220, 300); return; }
  setState(SPEAKING);
  WiFiClientSecure client; client.setInsecure();
  HTTPClient http;
  http.begin(client, String("https://api.elevenlabs.io/v1/text-to-speech/") + VOICE_ID + "/stream?output_format=pcm_16000");
  http.setTimeout(20000);
  http.addHeader("xi-api-key", ELEVEN_KEY);
  http.addHeader("Content-Type", "application/json");
  JsonDocument req;
  req["text"] = text;
  req["model_id"] = "eleven_flash_v2_5";
  req["language_code"] = "es";
  String payload; serializeJson(req, payload);
  int code = http.POST(payload);
  if (code == 200) {
    speaker.reset();
    http.writeToStream(&speaker);
  } else {
    Serial.printf("ElevenLabs %d: %s\n", code, http.getString().c_str());
    playTone(220, 300);
  }
  http.end();
}

// ---------- Groq Whisper ----------
void putLE(uint8_t* p, uint32_t v, int bytes) { for (int i = 0; i < bytes; i++) p[i] = (v >> (8 * i)) & 0xFF; }

bool prepareBody() {
  bodyHead = String("--") + BOUNDARY + "\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\nwhisper-large-v3-turbo\r\n"
           + "--" + BOUNDARY + "\r\nContent-Disposition: form-data; name=\"language\"\r\n\r\nes\r\n"
           + "--" + BOUNDARY + "\r\nContent-Disposition: form-data; name=\"response_format\"\r\n\r\ntext\r\n"
           + "--" + BOUNDARY + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"voz.wav\"\r\nContent-Type: audio/wav\r\n\r\n";
  bodyTail = String("\r\n--") + BOUNDARY + "--\r\n";
  size_t maxLen = bodyHead.length() + 44 + MAX_SAMPLES * 2 + bodyTail.length();
  body = (uint8_t*)ps_malloc(maxLen);
  if (!body) return false;
  memcpy(body, bodyHead.c_str(), bodyHead.length());
  rec = (int16_t*)(body + bodyHead.length() + 44);
  return true;
}

String transcribe() {
  uint32_t audioBytes = recLen * 2;
  uint8_t* h = body + bodyHead.length();
  memcpy(h, "RIFF", 4); putLE(h + 4, 36 + audioBytes, 4); memcpy(h + 8, "WAVEfmt ", 8);
  putLE(h + 16, 16, 4); putLE(h + 20, 1, 2); putLE(h + 22, 1, 2); putLE(h + 24, SAMPLE_RATE, 4);
  putLE(h + 28, SAMPLE_RATE * 2, 4); putLE(h + 32, 2, 2); putLE(h + 34, 16, 2);
  memcpy(h + 36, "data", 4); putLE(h + 40, audioBytes, 4);
  size_t len = bodyHead.length() + 44 + audioBytes;
  memcpy(body + len, bodyTail.c_str(), bodyTail.length());
  len += bodyTail.length();

  WiFiClientSecure client; client.setInsecure();
  HTTPClient http;
  http.begin(client, "https://api.groq.com/openai/v1/audio/transcriptions");
  http.setTimeout(20000);
  http.addHeader("Authorization", String("Bearer ") + GROQ_KEY);
  http.addHeader("Content-Type", String("multipart/form-data; boundary=") + BOUNDARY);
  int code = http.POST(body, len);
  String text = http.getString();
  http.end();
  if (code != 200) { Serial.printf("Groq %d: %s\n", code, text.c_str()); return ""; }
  text.trim();
  return text;
}

// ---------- Entender lo que dijo ----------
String normalize(String s) {
  s.toLowerCase();
  const char* from[] = {"á", "é", "í", "ó", "ú", "ü", "Á", "É", "Í", "Ó", "Ú"};
  const char* to[]   = {"a", "e", "i", "o", "u", "u", "a", "e", "i", "o", "u"};
  for (int i = 0; i < 11; i++) s.replace(from[i], to[i]);
  const char* punct[] = {",", ".", "¿", "?", "¡", "!", ";", ":", "\"", "-"};
  for (auto p : punct) s.replace(p, " ");
  while (s.indexOf("  ") >= 0) s.replace("  ", " ");
  s.trim();
  return s;
}

bool isIn(const String& w, const char* const* list, int n) {
  for (int i = 0; i < n; i++) if (w == list[i]) return true;
  return false;
}

// Devuelve true si dijo "oye Mise" al principio; en command deja lo que siguió
bool findWake(const String& norm, String& command) {
  const char* const MISE[] = {"mise", "mice", "misse", "mize", "mici", "meese", "mixe", "mies", "miz"};
  // solo cuentan después de "oye". Whisper oye "Mis" como "mío", "mía", "mi"...
  const char* const MISE_WEAK[] = {"mis", "miss", "misa", "me", "mio", "mia", "mi", "mios", "mias", "midz"};
  const char* const OYE[] = {"oye", "oie", "olle", "hoy", "oi", "hey", "ey", "o", "oyes"};
  String words[24]; int n = 0;
  int start = 0;
  while (n < 24 && start < (int)norm.length()) {
    int sp = norm.indexOf(' ', start);
    if (sp < 0) sp = norm.length();
    words[n++] = norm.substring(start, sp);
    start = sp + 1;
  }
  // En cualquier parte de la frase: en un lugar ruidoso la grabación puede empezar
  // con la plática de alguien más ("...superinteligencia. Oye Mis, ¿cuánto pesa?").
  // Lejos del inicio exige "oye" antes, para que un "mice" suelto no la active.
  for (int i = 0; i < n; i++) {
    bool afterOye = i > 0 && isIn(words[i - 1], OYE, 9);
    bool strong = isIn(words[i], MISE, 9) && (i < 3 || afterOye);
    if (strong || (afterOye && isIn(words[i], MISE_WEAK, 10))) {
      command = "";
      for (int j = i + 1; j < n; j++) command += (command.length() ? " " : "") + words[j];
      return true;
    }
  }
  return false;
}

// ---------- Plataforma ----------
int postJson(const char* path, const String& payload, String& response, int timeoutMs) {
  if (WiFi.status() != WL_CONNECTED) return -1;
  WiFiClientSecure client; client.setInsecure();  // demo de hackathon: no valida el certificado
  HTTPClient http;
  http.begin(client, String(API_BASE) + path);
  http.setTimeout(timeoutMs);
  http.addHeader("Content-Type", "application/json");
#ifdef DEVICE_TOKEN
  if (strlen(DEVICE_TOKEN) > 0) http.addHeader("x-device-token", DEVICE_TOKEN);
#endif
  int code = http.POST(payload);
  response = http.getString();
  http.end();
  return code;
}

// Manda gramos enteros: para la cocina sobra, y la SI no ve decimales que cambian solos
bool sendWeight(float g) {
  g = round(g);
  if (fabs(g) < 1) g = 0;
  char body[96];
  snprintf(body, sizeof(body), "{\"deviceId\":\"%s\",\"grams\":%.0f}", DEVICE_ID, g);
  String resp;
  int code = postJson("/api/scale", body, resp, 5000);
  lastSendAt = millis();
  lastReady = millis();  // el POST tarda; no es que el HX711 se haya ido
  if (code == 201) { lastSentGrams = g; return true; }
  Serial.printf("/api/scale %d: %s\n", code, resp.c_str());
  return false;
}

void addHistory(const char* role, const String& text) {
  if (histCount == MAX_HISTORY) {  // tira el turno más viejo (pregunta + respuesta)
    for (int i = 2; i < MAX_HISTORY; i++) { histRole[i - 2] = histRole[i]; histText[i - 2] = histText[i]; }
    histCount -= 2;
  }
  histRole[histCount] = role; histText[histCount] = text; histCount++;
}

// Le pregunta a la SI de Mise (Claude con las herramientas de recetas, inventario y báscula)
String askPlatform(const String& question) {
  if (millis() - lastChatAt > HISTORY_RESET_MS) histCount = 0;
  // Que leer_bascula tenga el peso de este momento, pero sin cambiarlo por 1–2 g de deriva
  if (fabs(grams - lastSentGrams) >= SEND_CHANGE_G) sendWeight(grams);
  addHistory("user", question);
  JsonDocument req;
  JsonArray msgs = req["messages"].to<JsonArray>();
  for (int i = 0; i < histCount; i++) {
    JsonObject m = msgs.add<JsonObject>();
    m["role"] = histRole[i]; m["content"] = histText[i];
  }
  req["deviceId"] = DEVICE_ID;
  req["source"] = "bascula";  // la app lo muestra en el chat y contesta en una frase
  String payload; serializeJson(req, payload);
  String resp;
  int code = postJson("/api/chat", payload, resp, 45000);
  lastChatAt = millis();
  if (code != 200) {
    Serial.printf("/api/chat %d: %s\n", code, resp.c_str());
    histCount--;  // esa pregunta no tuvo respuesta
    return code == 429 ? "Estoy saturada, pregúntame en unos segundos." : "No pude hablar con la plataforma.";
  }
  JsonDocument res;
  if (deserializeJson(res, resp)) return "No entendí la respuesta de la plataforma.";
  String text = res["text"] | "";
  if (text.length() == 0) text = "Listo.";
  addHistory("assistant", text);
  return text;
}

// Whisper le pega frases que nadie dijo ("gracias", "subtítulos...") al final del audio
String stripFiller(String cmd) {
  const char* const FILLER[] = {"gracias", "muchas gracias", "gracias por ver", "subtitulos realizados por la comunidad de amara org", "suscribete"};
  for (auto f : FILLER) {
    String fs = f;
    if (cmd == fs) return "";
    if (cmd.endsWith(" " + fs)) cmd = cmd.substring(0, cmd.length() - fs.length() - 1);
  }
  cmd.trim();
  return cmd;
}

void handleCommand(String cmd) {
  cmd = stripFiller(cmd);
  Serial.println("Orden: [" + cmd + "]");
  if (cmd.length() == 0) {
    say("¿Dime?");
    followUntil = millis() + FOLLOW_MS;
    return;
  }
  followUntil = 0;
  // Whisper oye "pon la tara" como "ponla en cara", "ponla para"...
  bool tara = cmd.indexOf("tara") >= 0 || cmd.indexOf("cero") >= 0 ||
              (cmd.startsWith("pon") && (cmd.endsWith("cara") || cmd.endsWith("para") || cmd.endsWith("tarra")));
  if (tara) {
    scale.tare(10); saveOffset();
    grams = 0; lastGrams = 0; plateEmpty = true; peakGrams = 0;
    say("Listo, en cero.");
  } else if (cmd.length() <= 22 && (cmd.indexOf("pesa") >= 0 || cmd.indexOf("peso") >= 0 || cmd.indexOf("cuanto hay") >= 0)) {
    // Solo frases cortas ("¿cuánto pesa?"); "¿cuánto pesa la harina de los brownies?" va a la plataforma
    int g = (int)round(grams);
    if (abs(g) < 2) say("No hay nada en el plato.");
    else say(String("Hay ") + g + " gramos.");
  } else {
    // Todo lo demás lo contesta la SI de la plataforma: recetas, tandas, inventario...
    String answer = askPlatform(cmd);
    Serial.println("Mise: " + answer);
    say(answer);
    followUntil = millis() + FOLLOW_MS;  // para seguir ("listo", "siguiente") sin decir "oye Mis"
  }
}

void process() {
  setState(THINKING);  // sin bip aquí: solo suena cuando reconoce "oye Mis"
  String text = transcribe();
  Serial.println("Escuché: " + text);
  String norm = normalize(text);
  String cmd;
  if (findWake(norm, cmd)) {
    playTone(990, 80);
    handleCommand(cmd);
  } else if (recStartMs < followUntil && norm.length() > 0) {
    handleCommand(norm);  // empezó a hablar dentro de la ventana, aunque la transcripción llegue después
  }
  // Tira lo que el micrófono acumuló mientras hablaba la bocina
  int32_t junk[FRAME];
  unsigned long t = millis();
  while (millis() - t < 150) mic.readBytes((char*)junk, sizeof(junk));
  loudFrames = 0; silentFrames = 0;
  lastReady = millis();  // estuvo ocupada hablando, no es que el HX711 se haya ido
  setState(IDLE);
}

// Una vuelta de 20 ms de micrófono
void audioStep() {
  int32_t raw[FRAME];
  size_t n = mic.readBytes((char*)raw, sizeof(raw)) / sizeof(int32_t);
  if (n == 0) return;
  double sumsq = 0;
  for (size_t i = 0; i < n; i++) {
    int16_t s = constrain(raw[i] >> 14, -32768, 32767);
    sumsq += (double)s * s;
    if (vstate == RECORDING) {
      if (recLen < MAX_SAMPLES) rec[recLen++] = s;
    } else {
      preroll[prerollPos] = s;
      prerollPos = (prerollPos + 1) % PREROLL;
    }
  }
  float rms = sqrt(sumsq / n);
  float trig = max(noiseFloor * TRIG_RATIO, (float)MIN_LEVEL);

  if (showLevel) {
    static unsigned long lastPrint = 0;
    if (millis() - lastPrint > 200) { Serial.printf("nivel %.0f  fondo %.0f  umbral %.0f\n", rms, noiseFloor, trig); lastPrint = millis(); }
  }

  if (vstate == IDLE) {
    // Aprende el ruido de fondo: baja rápido, sube lento (~4 s). Así se adapta
    // a un lugar ruidoso aunque nunca haya silencio, pero una frase no lo mueve.
    if (rms < noiseFloor) noiseFloor = noiseFloor * 0.9 + rms * 0.1;
    else noiseFloor = noiseFloor * 0.995 + rms * 0.005;
    loudFrames = rms > trig ? loudFrames + 1 : 0;
    if (loudFrames >= TRIG_FRAMES) {
      // empieza a grabar: primero lo de antes (preroll), en orden
      recLen = 0;
      for (int i = 0; i < PREROLL; i++) rec[recLen++] = preroll[(prerollPos + i) % PREROLL];
      speechSamples = 0; silentFrames = 0;
      recStartMs = millis();
      Serial.println("grabando...");
      setState(RECORDING);
    }
  } else if (vstate == RECORDING) {
    if (rms > trig * 0.6) { speechSamples += n; silentFrames = 0; }
    else silentFrames++;
    if (silentFrames >= END_SILENCE_FRAMES || recLen >= MAX_SAMPLES) {
      if (speechSamples >= MIN_SPEECH_SAMPLES && WiFi.status() == WL_CONNECTED) process();
      else { Serial.println("(muy corto, lo ignoro)"); setState(IDLE); }
    }
  }
}

// ---------- Monitor Serie ----------
void handleSerial() {
  String line = Serial.readStringUntil('\n');
  line.trim();
  if (line == "t") {
    if (!scale.wait_ready_timeout(1000)) { Serial.println("el HX711 no responde"); return; }
    scale.tare(20); saveOffset();
    grams = 0; plateEmpty = true; peakGrams = 0;
    Serial.println("tara lista");
  } else if (line.startsWith("c")) {
    float known = line.substring(1).toFloat();
    if (known <= 0) { Serial.println("uso: c 382"); return; }
    if (!scale.wait_ready_timeout(1000)) { Serial.println("el HX711 no responde"); return; }
    scale.set_scale(1.0);
    factor = scale.get_units(20) / known;
    scale.set_scale(factor);
    grams = scale.get_units(4); lastGrams = grams;
    plateEmpty = false; peakGrams = grams;
    prefs.putFloat("factor", factor);
    Serial.printf("factor = %.3f cuentas/g (guardado)\n", factor);
  } else if (line == "r") {
    if (!scale.wait_ready_timeout(1000)) { Serial.println("el HX711 no responde"); return; }
    Serial.printf("crudo = %ld\n", scale.read_average(10));
  } else if (line == "i") {
    // Busca qué hay conectado en SDA (8) y SCL (9). La OLED contesta en 0x3C o 0x3D.
    int found = 0;
    for (uint8_t addr = 1; addr < 127; addr++) {
      Wire.beginTransmission(addr);
      if (Wire.endTransmission() == 0) { Serial.printf("I2C: algo contesta en 0x%02X\n", addr); found++; }
    }
    if (!found) Serial.println("I2C: nada contesta. Revisa SDA al 8, SCL al 9, VCC y GND de la OLED");
  } else if (line == "I") {
    // Prueba la OLED en todas las combinaciones de pines libres (por si quedó en otros)
    const int P[] = {1, 2, 3, 7, 8, 9, 12, 13, 14, 18, 21, 38, 39, 40, 41, 42, 47, 48};
    const int NP = sizeof(P) / sizeof(P[0]);
    int hits = 0;
    for (int a = 0; a < NP; a++) for (int b = 0; b < NP; b++) {
      if (a == b) continue;
      Wire.end();
      Wire.begin(P[a], P[b]);
      Wire.setTimeOut(5);
      for (uint8_t addr : {0x3C, 0x3D}) {
        Wire.beginTransmission(addr);
        if (Wire.endTransmission() == 0) { Serial.printf("OLED en SDA=%d SCL=%d (0x%02X)\n", P[a], P[b], addr); hits++; }
      }
    }
    Wire.end();
    Wire.begin(OLED_SDA, OLED_SCL);
    Serial.println(hits ? "fin de la búsqueda" : "no la encontré en ningún par de pines: revisa VCC y GND");
  } else if (line == "v") {
    showLevel = !showLevel;
  } else if (line.startsWith("d ")) {
    String norm = normalize(line.substring(2)), cmd;
    if (findWake(norm, cmd)) handleCommand(cmd);
    else if (millis() < followUntil) handleCommand(norm);
    else Serial.println("(no dijo oye Mis)");
    setState(IDLE);
  }
}

// ---------- Báscula: una lectura, sin esperar ----------
void scaleStep() {
  if (millis() - lastReady > 1000) {
    Serial.println("esperando al HX711: revisa DT (10), SCK (11), VCC y GND");
    lastReady = millis();
  }
  if (!scale.is_ready()) return;
  lastReady = millis();
  float g = scale.get_units(1);  // una sola: ya está lista, no bloquea al micrófono
  grams = grams * 0.85 + g * 0.15;

  if (fabs(grams - lastGrams) > STABLE_G) { stableSince = millis(); lastGrams = grams; }
  stable = millis() - stableSince > STABLE_MS;

  // Seguimiento de cero (ver paso 1)
  if (grams > peakGrams) peakGrams = grams;
  if (!plateEmpty && peakGrams > 10 && fabs(grams) < ZERO_BAND_G && stable) plateEmpty = true;
  if (plateEmpty && stable && fabs(grams) > 0.3 && fabs(grams) < ZERO_BAND_G) {
    scale.set_offset(scale.get_offset() + (long)(grams * factor));
    grams = 0; lastGrams = 0;
    if (millis() - lastOffsetSave > 60000) saveOffset();
  }
  if (plateEmpty && fabs(grams) > PLACED_G) { plateEmpty = false; peakGrams = grams; }

  // Manda el peso a la plataforma: cuando se asienta en un valor nuevo, o el latido.
  // Solo sin voz en curso, porque el POST tarda y el micrófono se quedaría sin leer.
  if (vstate == IDLE && stable &&
      fabs(grams - lastSentGrams) >= SEND_CHANGE_G && millis() - lastSendAt > 1000) {
    sendWeight(grams);
  } else if (vstate == IDLE && millis() - lastSendAt > HEARTBEAT_MS && lastSentGrams > -9000) {
    sendWeight(lastSentGrams);  // latido: repite el último valor, no la lectura que se mueve poquito
  }

  static unsigned long lastDraw = 0;
  if (millis() - lastDraw > 150) { draw(); lastDraw = millis(); }
}

void setup() {
  Serial.begin(115200);
  delay(300);

  Wire.begin(OLED_SDA, OLED_SCL);
  if (!display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR)) Serial.println("no encuentro la OLED");

  prefs.begin("bascula", false);
  factor = prefs.getFloat("factor", 1.0);
  scale.begin(HX_DT, HX_SCK);
  scale.set_scale(factor);
  if (!scale.wait_ready_timeout(2000)) Serial.println("no responde el HX711: revisa DT, SCK, VCC y GND");
  else if (prefs.isKey("offset")) scale.set_offset(prefs.getLong("offset", 0));
  else { scale.tare(20); saveOffset(); }

  amp.setPins(AMP_BCLK, AMP_LRC, AMP_DIN);
  if (!amp.begin(I2S_MODE_STD, SAMPLE_RATE, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO)) Serial.println("no arrancó el amplificador");
  mic.setPins(MIC_SCK, MIC_WS, -1, MIC_SD);
  if (!mic.begin(I2S_MODE_STD, SAMPLE_RATE, I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_MONO, I2S_STD_SLOT_LEFT)) Serial.println("no arrancó el micrófono");
  if (!prepareBody()) Serial.println("no hay PSRAM: en Herramientas → PSRAM elige OPI PSRAM");

  // Busca la red: no importa el apóstrofo (el iPhone usa ’) ni las mayúsculas
  WiFi.mode(WIFI_STA);
  String ssid = WIFI_SSID;
  auto normSsid = [](String t) { t.replace("\xE2\x80\x99", "'"); t.replace("\xE2\x80\x98", "'"); t.toLowerCase(); t.trim(); return t; };
  int found = WiFi.scanNetworks();
  bool seen = false;
  Serial.printf("redes que veo (%d):\n", found);
  for (int i = 0; i < found; i++) {
    Serial.printf("  %s  (%d dBm)\n", WiFi.SSID(i).c_str(), WiFi.RSSI(i));
    if (normSsid(WiFi.SSID(i)) == normSsid(ssid)) { ssid = WiFi.SSID(i); seen = true; }
  }
  WiFi.scanDelete();
  if (!seen) Serial.println("no veo tu red: ¿el hotspot está prendido y en 2.4 GHz (iPhone: Maximizar compatibilidad)?");
  WiFi.begin(ssid.c_str(), WIFI_PASS);
  Serial.print("conectando a WiFi");
  for (int i = 0; i < 30 && WiFi.status() != WL_CONNECTED; i++) { delay(500); Serial.print("."); }
  Serial.println(WiFi.status() == WL_CONNECTED ? " listo" : " no se pudo: revisa WIFI_SSID y WIFI_PASS en secrets.h");

  lastReady = millis();
  playTone(880, 80); playTone(1320, 80);
  Serial.printf("lista. factor = %.3f. Di \"oye Mis\"\n", factor);
  setState(IDLE);
}

void loop() {
  if (Serial.available()) { handleSerial(); lastReady = millis(); }
  if (body) audioStep();
  scaleStep();
  if (WiFi.status() != WL_CONNECTED) {
    static unsigned long lastTry = 0;
    if (millis() - lastTry > 10000) { WiFi.reconnect(); lastTry = millis(); }
  }
}
