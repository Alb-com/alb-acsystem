#ifndef IOT_02_OLED_H
#define IOT_02_OLED_H

#include "SSD1306.h"

extern SSD1306 display;

void vSetupScreen();
void vScreen10pixelText(int x, int y, String szText);
void vScreen16pixelText(int x, int y, String szText);
void vScreen24pixelText(int x, int y, String szText);
void vScreenAccessGranted(String szName);
void vScreenAccessDenied();
void vScreenAccessGrantedFull(String szName, String szDatetime);
void vScreenAccessDeniedFull(String szName, String szDatetime);
void vScreenReady(String szIP);
void vScreenBoot();

#endif
