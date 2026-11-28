// Mise · báscula (ESP32 + HX711)
// Lee la celda de carga y manda el peso a la app cuando se estabiliza:
//   POST {API_URL}  { "deviceId": "...", "grams": 250.0 }
//
// Librería: "HX711" de Bogdan Necula (Arduino IDE → Library Manager).
// Placa: "ESP32 Dev Module" (paquete esp32 de Espressif).
//
// Antes de compilar: copia secrets.example.h a secrets.h y llénalo.
//
// Comandos por el Monitor Serie (115200 baudios):
//   t        tara (pone la báscula en 0)
//   c500     calibra con un peso conocido de 500 g sobre la plancha
//            e imprime el factor para pegarlo en CALIBRATION_FACTOR

#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include "HX711.h"
#include "secrets.h"  // WIFI_SSID, WIFI_PASS, API_URL, DEVICE_ID, DEVICE_TOKEN

// ---- Pines del HX711 ----
const int PIN_DOUT = 16;
const int PIN_SCK = 4;
const int PIN_TARE_BUTTON = 0;  // botón BOOT de la placa

// ---- Ajustes ----
float CALIBRATION_FACTOR = 420.0;     // cámbialo después de calibrar con "c"
const float MIN_CHANGE_G = 2.0;       // solo manda si cambió al menos esto
const float STABLE_RANGE_G = 1.5;     // variación máxima para considerarlo estable
const int STABLE_SAMPLES = 5;         // lecturas seguidas dentro del rango
const unsigned long MIN_SEND_MS = 400;
const unsigned long HEARTBEAT_MS = 20000;

HX711 scale;
float window_[STABLE_SAMPLES];
int windowIdx = 0;
int windowCount = 0;
float lastSent = -9999;
float lastPrinted = -9999;
unsigned long lastSendAt = 0;

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  Serial.printf("Conectando a %s", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 15000) {
    delay(300);
    Serial.print(".");
  }
  Serial.println(WiFi.status() == WL_CONNECTED ? " listo" : " sin conexión (reintento luego)");
}

bool sendWeight(float grams) {
  if (WiFi.status() != WL_CONNECTED) return false;
  WiFiClientSecure client;
  client.setInsecure();  // demo de hackatón: no valida el certificado
  HTTPClient http;
  http.setTimeout(5000);
  if (!http.begin(client, API_URL)) return false;
  http.addHeader("Content-Type", "application/json");
  if (strlen(DEVICE_TOKEN) > 0) http.addHeader("x-device-token", DEVICE_TOKEN);
  char body[96];
  snprintf(body, sizeof(body), "{\"deviceId\":\"%s\",\"grams\":%.1f}", DEVICE_ID, grams);
  int code = http.POST(body);
  http.end();
  Serial.printf("→ %.1f g  (HTTP %d)\n", grams, code);
  return code == 201;
}

void tare() {
  scale.tare(15);
  windowCount = 0;
  Serial.println("Tara lista (0 g)");
  Serial.println("W:0.0");
  lastPrinted = 0;
  lastSendAt = millis();
  if (sendWeight(0)) lastSent = 0;
}

void handleSerial() {
  if (!Serial.available()) return;
  String cmd = Serial.readStringUntil('\n');
  cmd.trim();
  if (cmd == "t") {
    tare();
  } else if (cmd.startsWith("c")) {
    float known = cmd.substring(1).toFloat();
    if (known <= 0) {
      Serial.println("Uso: c500  (con 500 g sobre la plancha)");
      return;
    }
    scale.set_scale(1.0);
    float raw = scale.get_units(20);
    CALIBRATION_FACTOR = raw / known;
    scale.set_scale(CALIBRATION_FACTOR);
    Serial.printf("Factor nuevo: %.2f  → pégalo en CALIBRATION_FACTOR\n", CALIBRATION_FACTOR);
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_TARE_BUTTON, INPUT_PULLUP);
  scale.begin(PIN_DOUT, PIN_SCK);
  scale.set_scale(CALIBRATION_FACTOR);
  Serial.println("Mise · báscula. Quita todo de la plancha…");
  delay(1500);
  scale.tare(15);
  connectWifi();
  tare();
}

void loop() {
  handleSerial();
  connectWifi();

  if (digitalRead(PIN_TARE_BUTTON) == LOW) {
    tare();
    delay(500);
  }

  if (!scale.is_ready()) return;
  float g = scale.get_units(3);
  if (fabs(g) < 0.5) g = 0;  // ruido alrededor de cero

  window_[windowIdx] = g;
  windowIdx = (windowIdx + 1) % STABLE_SAMPLES;
  if (windowCount < STABLE_SAMPLES) {
    windowCount++;
    return;
  }

  float lo = window_[0], hi = window_[0], sum = 0;
  for (int i = 0; i < STABLE_SAMPLES; i++) {
    lo = min(lo, window_[i]);
    hi = max(hi, window_[i]);
    sum += window_[i];
  }
  float stable = sum / STABLE_SAMPLES;

  bool isStable = (hi - lo) <= STABLE_RANGE_G;
  bool changed = fabs(stable - lastPrinted) >= MIN_CHANGE_G;
  bool cooled = millis() - lastSendAt >= MIN_SEND_MS;
  // Latido: aunque no cambie, manda el peso cada 20 s para que la app vea la báscula conectada.
  bool heartbeat = millis() - lastSendAt >= HEARTBEAT_MS;

  if (isStable && ((changed && cooled) || heartbeat)) {
    // Línea para la app por USB (botón "Conectar báscula por USB" en Chrome).
    Serial.printf("W:%.1f\n", stable);
    lastPrinted = stable;
    lastSendAt = millis();
    if (sendWeight(stable)) lastSent = stable;
  }
}
