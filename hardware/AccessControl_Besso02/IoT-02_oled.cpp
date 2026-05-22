#include "IoT-02_pinout.h"
#include "IoT-02_oled.h"

void vSetupScreen() {
  display.init();
  display.flipScreenVertically();
}

void vScreen10pixelText(int x, int y, String szText) {
  display.clear();
  display.setTextAlignment(TEXT_ALIGN_LEFT);
  display.setFont(ArialMT_Plain_10);
  display.drawString(x, y, szText);
  display.display();
}

void vScreen16pixelText(int x, int y, String szText) {
  display.clear();
  display.setTextAlignment(TEXT_ALIGN_LEFT);
  display.setFont(ArialMT_Plain_16);
  display.drawString(x, y, szText);
  display.display();
}

void vScreen24pixelText(int x, int y, String szText) {
  display.clear();
  display.setTextAlignment(TEXT_ALIGN_LEFT);
  display.setFont(ArialMT_Plain_24);
  display.drawString(x, y, szText);
  display.display();
}

// ── Pantallas del sistema de acceso ──────────────

void vScreenBoot() {
  display.clear();
  display.setTextAlignment(TEXT_ALIGN_CENTER);
  display.setFont(ArialMT_Plain_10);
  display.drawString(64, 0, "ALB-ACS v1.0");
  display.drawLine(10, 13, 118, 13);
  display.setFont(ArialMT_Plain_16);
  display.drawString(64, 18, "ACCESS");
  display.drawString(64, 35, "CONTROL");
  display.setFont(ArialMT_Plain_10);
  display.drawString(64, 54, "Conectando...");
  display.display();
}

void vScreenReady(String szIP) {
  display.clear();
  display.setTextAlignment(TEXT_ALIGN_CENTER);
  display.setFont(ArialMT_Plain_10);
  display.drawString(64, 0, "ALB-ACS v1.0");
  display.drawLine(0, 13, 128, 13);

  display.setFont(ArialMT_Plain_16);
  display.drawString(64, 18, "STANDBY");

  display.setFont(ArialMT_Plain_10);
  display.drawString(64, 40, "IP: " + szIP);
  display.drawString(64, 52, "Esperando acceso...");
  display.display();
}

void vScreenAccessGranted(String szName) {
  vScreenAccessGrantedFull(szName, "");
}

void vScreenAccessDenied() {
  vScreenAccessDeniedFull("Desconocido", "");
}

void vScreenAccessGrantedFull(String szName, String szDatetime) {
  display.clear();
  display.setTextAlignment(TEXT_ALIGN_CENTER);

  display.setFont(ArialMT_Plain_10);
  display.drawString(64, 0, "ALB-ACS v1.0");

  display.setFont(ArialMT_Plain_16);
  display.drawString(64, 13, "PERMITIDO");

  display.drawLine(0, 31, 128, 31);

  display.setFont(ArialMT_Plain_10);
  if (szName.length() > 20) szName = szName.substring(0, 20);
  display.drawString(64, 34, szName);
  if (szDatetime.length() > 0) {
    display.drawString(64, 46, szDatetime);
  }

  display.display();
}

void vScreenAccessDeniedFull(String szName, String szDatetime) {
  display.clear();
  display.setTextAlignment(TEXT_ALIGN_CENTER);

  display.setFont(ArialMT_Plain_10);
  display.drawString(64, 0, "ALB-ACS v1.0");

  display.setFont(ArialMT_Plain_16);
  display.drawString(64, 12, "DENEGADO");

  display.setFont(ArialMT_Plain_10);
  display.drawLine(0, 30, 128, 30);

  if (szName.length() > 20) szName = szName.substring(0, 20);
  display.drawString(64, 32, szName);

  if (szDatetime.length() > 0) {
    display.drawString(64, 44, szDatetime);
  }

  display.display();
}
