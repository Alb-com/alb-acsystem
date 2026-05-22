/*
 * ============================================
 *  ACCESS CONTROL SYSTEM — Placa Besso 02
 * ============================================
 *
 * Sistema de control de acceso por reconocimiento facial.
 * La placa recibe eventos MQTT del servidor y muestra
 * el resultado en la pantalla OLED + LEDs + rele.
 *
 * Acceso PERMITIDO:
 *   - LED verde ON
 *   - OLED: nombre usuario + "ACCESO PERMITIDO"
 *   - Rele activado (puerta abierta)
 *
 * Acceso DENEGADO:
 *   - LED rojo ON
 *   - OLED: "Persona No Identificada" + "ACCESO NO PERMITIDO"
 *   - Rele desactivado
 *
 * Basado en el codigo IoT-02 de Jordi Binefa (things.cat)
 * Adaptado para el proyecto de control de acceso.
 *
 * Librerias necesarias:
 *   - PubSubClient (Nick O'Leary)
 *   - ArduinoJson (Benoit Blanchon)
 *   - ESP8266 and ESP32 OLED driver for SSD1306 displays (ThingPulse)
 */

#include "IoT-02_pinout.h"
#include "IoT-02_common.h"

#include <WiFi.h>
#include "IoT-02_wifiMng.h"
#include "IoT-02_mqttCredentials.h"
#include <PubSubClient.h>
#include <ArduinoJson.h>

#include "IoT-02_oled.h"
SSD1306 display(0x3c, I2C_SDA, I2C_SCL);

// ══════════════════════════════════════════════
//  MQTT
// ══════════════════════════════════════════════
WiFiClient espClient;
PubSubClient client(espClient);

#define MAC_SIZE 15
char sMac[MAC_SIZE];

// Topicos MQTT del sistema de acceso
#define TOPIC_ACCESS   "acceso/resultado"
#define TOPIC_HARDWARE "estado/hardware"

// Timer para auto-reset de pantalla
unsigned long displayTimer = 0;
bool displayActive = false;
#define DISPLAY_TIME 8000  // 8 segundos mostrando resultado

SemaphoreHandle_t xMutex;

// ══════════════════════════════════════════════
//  MQTT Callback — Aqui llegan los eventos
// ══════════════════════════════════════════════
void receivedCallback(char* topic, byte* payload, unsigned int length) {
  String szTopic = String(topic);

  // Parsear JSON
  StaticJsonDocument<512> doc;
  DeserializationError error = deserializeJson(doc, payload, length);
  if (error) {
    Serial.print("[MQTT] Error JSON: ");
    Serial.println(error.c_str());
    return;
  }

  Serial.print("[MQTT] Topic: ");
  Serial.println(szTopic);

  // ── acceso/resultado ──
  if (szTopic == TOPIC_ACCESS) {
    const char* status = doc["status"];
    const char* name = doc["name"] | "---";
    bool granted = (strcmp(status, "granted") == 0);

    Serial.print("[ACCESO] ");
    Serial.print(name);
    Serial.print(" -> ");
    Serial.println(granted ? "PERMITIDO" : "DENEGADO");

    // LEDs: verde = acceso, rojo = denegado
    digitalWrite(LED_G, granted ? HIGH : LOW);
    digitalWrite(LED_R, granted ? LOW  : HIGH);
    // Apagar los otros LEDs
    digitalWrite(LED_Y, LOW);
    digitalWrite(LED_W, LOW);

    // Rele (simula puerta)
    vLatchingRelay(granted);

    // Pantalla OLED
    xSemaphoreTake(xMutex, portMAX_DELAY);
    if (granted) {
      vScreenAccessGranted(String(name));
    } else {
      vScreenAccessDenied();
    }
    xSemaphoreGive(xMutex);

    // Timer para volver a pantalla de espera
    displayTimer = millis();
    displayActive = true;
  }

  // ── estado/hardware ──
  if (szTopic == TOPIC_HARDWARE) {
    const char* led = doc["led"] | "";
    const char* hwName = doc["name"] | "";
    const char* hwDatetime = doc["datetime"] | "";

    if (strcmp(led, "green") == 0) {
      digitalWrite(LED_G, HIGH);
      digitalWrite(LED_R, LOW);
      vLatchingRelay(true);

      xSemaphoreTake(xMutex, portMAX_DELAY);
      vScreenAccessGrantedFull(String(hwName), String(hwDatetime));
      xSemaphoreGive(xMutex);

    } else if (strcmp(led, "red") == 0) {
      digitalWrite(LED_G, LOW);
      digitalWrite(LED_R, HIGH);
      vLatchingRelay(false);

      xSemaphoreTake(xMutex, portMAX_DELAY);
      vScreenAccessDeniedFull(String(hwName), String(hwDatetime));
      xSemaphoreGive(xMutex);
    }
    displayTimer = millis();
    displayActive = true;
  }
}

// ══════════════════════════════════════════════
//  MQTT Connect
// ══════════════════════════════════════════════
void mqttconnect() {
  while (!client.connected()) {
    Serial.print("[MQTT] Conectando a ");
    Serial.print(mqtt_server);
    Serial.print("...");

    String clientId = "Besso02_" + String(sMac);

    bool connected;
    if (strlen(mqtt_user) > 0) {
      connected = client.connect(clientId.c_str(), mqtt_user, mqtt_password);
    } else {
      connected = client.connect(clientId.c_str());
    }

    if (connected) {
      Serial.println(" OK!");

      // Suscribirse a los topicos del sistema de acceso
      client.subscribe(TOPIC_ACCESS);
      client.subscribe(TOPIC_HARDWARE);
      Serial.println("[MQTT] Suscrito a: acceso/resultado, estado/hardware");

      // Mostrar pantalla lista
      xSemaphoreTake(xMutex, portMAX_DELAY);
      vScreenReady(WiFi.localIP().toString());
      xSemaphoreGive(xMutex);

    } else {
      Serial.print(" FALLO (rc=");
      Serial.print(client.state());
      Serial.println(") reintentando en 5s...");
      vTaskDelay(5000 / portTICK_PERIOD_MS);
    }
  }
}

// ══════════════════════════════════════════════
//  Task: MQTT (corre en nucleo separado)
// ══════════════════════════════════════════════
void vMqttTask(void *parameter) {
  if (xMutex == NULL) xMutex = xSemaphoreCreateMutex();

  // Conectar WiFi
  vSetupWifi();
  szGetMac().toCharArray(sMac, MAC_SIZE);
  Serial.print("[WiFi] IP: ");
  Serial.println(WiFi.localIP());

  // Mostrar MAC en OLED
  xSemaphoreTake(xMutex, portMAX_DELAY);
  vScreen10pixelText(0, 30, String("MAC: ") + String(sMac));
  xSemaphoreGive(xMutex);
  delay(1000);

  // Configurar MQTT
  client.setServer(mqtt_server, mqtt_port);
  client.setCallback(receivedCallback);
  client.setBufferSize(512);

  // Loop MQTT
  for (;;) {
    if (!client.connected()) {
      mqttconnect();
    }
    client.loop();
    vTaskDelay(50 / portTICK_PERIOD_MS);
  }
  vTaskDelete(NULL);
}

// ══════════════════════════════════════════════
//  Task: Auto-reset pantalla y LEDs
// ══════════════════════════════════════════════
void vDisplayResetTask(void *parameter) {
  for (;;) {
    if (displayActive && (millis() - displayTimer >= DISPLAY_TIME)) {
      // Apagar LEDs
      digitalWrite(LED_G, LOW);
      digitalWrite(LED_R, LOW);
      digitalWrite(LED_Y, LOW);
      digitalWrite(LED_W, LOW);

      // Rele off (puerta cerrada)
      vLatchingRelay(false);

      // Volver a pantalla de espera
      xSemaphoreTake(xMutex, portMAX_DELAY);
      vScreenReady(WiFi.localIP().toString());
      xSemaphoreGive(xMutex);

      displayActive = false;
      Serial.println("[SYSTEM] Reset -> Esperando acceso...");
    }
    vTaskDelay(500 / portTICK_PERIOD_MS);
  }
  vTaskDelete(NULL);
}

// ══════════════════════════════════════════════
//  SETUP
// ══════════════════════════════════════════════
void setup() {
  Serial.begin(115200);
  Serial.println();
  Serial.println("========================================");
  Serial.println("  ACCESS CONTROL — Besso 02");
  Serial.println("========================================");

  // Inicializar IO
  vSetupIO();

  // Inicializar OLED
  vSetupScreen();
  vScreenBoot();

  // Test LEDs
  Serial.println("[TEST] LEDs...");
  digitalWrite(LED_G, HIGH); delay(300); digitalWrite(LED_G, LOW);
  digitalWrite(LED_Y, HIGH); delay(300); digitalWrite(LED_Y, LOW);
  digitalWrite(LED_R, HIGH); delay(300); digitalWrite(LED_R, LOW);
  digitalWrite(LED_W, HIGH); delay(300); digitalWrite(LED_W, LOW);
  Serial.println("[TEST] OK");

  xMutex = xSemaphoreCreateMutex();

  // Task MQTT (WiFi + MQTT en nucleo 0)
  xTaskCreatePinnedToCore(
    vMqttTask,
    "MQTT Task",
    8192,
    NULL,
    1,
    NULL,
    0  // Nucleo 0
  );

  // Task reset pantalla (nucleo 1)
  xTaskCreatePinnedToCore(
    vDisplayResetTask,
    "Display Reset",
    4096,
    NULL,
    1,
    NULL,
    1  // Nucleo 1
  );
}

// ══════════════════════════════════════════════
//  LOOP (vacio — todo corre en tasks)
// ══════════════════════════════════════════════
void loop() {
  vTaskDelay(100 / portTICK_PERIOD_MS);
}
