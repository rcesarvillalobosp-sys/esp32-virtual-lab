/**
 * Proyecto «Presencia por Wi-Fi»: el ESP32 mide el canal (CSI) con el router y detecta si hay
 * alguien en la sala. El algoritmo es csi_presence, del proyecto esp32-wifi-presence:
 *   - Arduino: la biblioteca en C tal cual (firmware/arduino/csi_presence.c).
 *   - MicroPython: el mismo algoritmo traducido línea a línea (para poder editarlo sin compilar).
 * El canal lo genera el modelo físico de src/net/csi.ts. Ver docs/proyectos/presencia-wifi.md.
 */

export const PRESENCE_INO = String.raw`// Presencia por Wi-Fi (CSI) con la biblioteca csi_presence: el mismo algoritmo del firmware
// ESP-IDF de github.com/rcesarvillalobosp-sys/esp32-wifi-presence.
//
// 1. Se conecta al router y le pide 50 paquetes por segundo (cada respuesta trae su CSI).
// 2. Calibra 20 s con la sala VACÍA (no pongas a la persona hasta que termine).
// 3. Cada segundo imprime una línea JSON con el estado y las puntuaciones.
// LED en GPIO2: encendido = presencia, parpadeo = movimiento. Escribe "calibrar" para repetir.
#include <WiFi.h>
#include "csi_presence.h"

const char* SSID = "LabESP32";
const char* CLAVE = "esp32lab";
const int RITMO = 50;          // paquetes por segundo
const int CALIBRACION_S = 20;  // segundos con la sala vacía
const int LED = 2;

csip_t det;
int8_t csi[128];
float amp[CSIP_MAX_SC];
csip_result_t r;
uint32_t ultimoInforme = 0;
String orden;

void conectar() {
  if (WiFi.status() == WL_CONNECTED) return;
  Serial.printf("Conectando a %s", SSID);
  WiFi.begin(SSID, CLAVE);
  while (WiFi.status() != WL_CONNECTED) {
    delay(250);
    Serial.print(".");
  }
  Serial.printf("\nConectado: IP %s, RSSI %d dBm\n", WiFi.localIP().toString().c_str(), WiFi.RSSI());
}

void calibrar() {
  Serial.printf("Calibrando %d s: la sala debe estar vacía.\n", CALIBRACION_S);
  csip_start_calibration(&det, CALIBRACION_S * RITMO);
}

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);

  csip_config_t cfg;
  csip_default_config(&cfg);
  cfg.packet_rate_hz = RITMO;
  cfg.motion_window = RITMO;          // 1 s
  cfg.presence_window = 3 * RITMO;    // 3 s
  cfg.eval_every = RITMO / 5;         // 5 decisiones por segundo
  // Subportadoras útiles del L-LTF (sin la 1: inválida en ESP32-C3/S3).
  bool mascara[CSIP_MAX_SC];
  for (int k = 0; k < CSIP_MAX_SC; k++) mascara[k] = (k >= 2 && k <= 26) || (k >= 38 && k <= 63);
  csip_init(&det, &cfg, mascara, CSIP_MAX_SC);

  conectar();
  WiFi.enableCSI(RITMO);
  calibrar();
}

void loop() {
  int rssi = 0;
  uint32_t t = 0;
  if (WiFi.readCSI(csi, sizeof csi, &rssi, &t) == 0) {  // sin red: reconectar
    conectar();
    return;
  }
  int n = csip_amplitudes(csi, sizeof csi, amp, CSIP_MAX_SC);
  r = csip_process(&det, amp, n, t);
  if (r.changed) Serial.printf("estado: %s\n", csip_state_name(r.state));

  // LED: fijo con presencia, parpadeo de 0,5 s con movimiento, rápido calibrando.
  if (r.state == CSIP_STATE_MOTION) digitalWrite(LED, (t / 250) % 2);
  else if (r.state == CSIP_STATE_CALIBRATING) digitalWrite(LED, (t / 100) % 2);
  else digitalWrite(LED, r.state == CSIP_STATE_PRESENCE);

  if (t - ultimoInforme >= 1000) {
    ultimoInforme = t;
    Serial.printf("{\"t\":%lu,\"estado\":\"%s\",\"mov\":%.3g,\"umbral_mov\":%.3g,\"pres\":%.4f,\"umbral_pres\":%.4f,\"rssi\":%d,\"cal\":%.2f}\n",
                  (unsigned long)t, csip_state_name(r.state), r.motion_score, r.motion_threshold,
                  r.presence_score, r.presence_threshold, rssi, det.calibrated ? 1.0 : r.calibration_progress);
  }

  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      if (orden == "calibrar") calibrar();
      orden = "";
    } else if (orden.length() < 20) {
      orden += c;
    }
  }
}
`;

export const PRESENCE_PY = String.raw`# Presencia por Wi-Fi (CSI) en MicroPython: el algoritmo csi_presence del proyecto
# github.com/rcesarvillalobosp-sys/esp32-wifi-presence, traducido línea a línea desde C.
#
# 1. Se conecta al router y le pide 50 paquetes por segundo (cada respuesta trae su CSI).
# 2. Calibra 20 s con la sala VACÍA (no pongas a la persona hasta que termine).
# 3. Cada segundo imprime una línea JSON con el estado y las puntuaciones.
# LED en GPIO2: encendido = presencia, parpadeo = movimiento. Escribe "calibrar" para repetir.
import json
import math
import network
import time
from machine import Pin, UART

SSID, CLAVE = "LabESP32", "esp32lab"
RITMO = 50                       # paquetes por segundo
CALIBRACION_S = 20               # segundos con la sala vacía
K_MOV, K_PRES = 4.0, 5.0         # umbral = media + k·desviación (sala vacía)
MIN_MOV, MIN_PRES = 1e-6, 0.015  # umbrales mínimos
ON, OFF = 2, 5                   # histéresis: evaluaciones para activar / desactivar
RETENCION_MS = 5000              # se mantiene "presencia" tras la última detección
VENTANA = RITMO                  # 1 s de turbulencia para el movimiento
PERFIL = 3 * RITMO               # media móvil del perfil: 3 s
EVALUAR = RITMO // 5             # 5 decisiones por segundo
SEL = [k for k in range(64) if 2 <= k <= 26 or 38 <= k <= 63]

led = Pin(2, Pin.OUT)
consola = UART(0, 115200)


def amplitudes(buf):
    """|H| de cada subportadora: el búfer trae pares (imag, real) con signo."""
    a = [0.0] * 64
    for k in range(64):
        im, re = buf[2 * k], buf[2 * k + 1]
        im = im - 256 if im > 127 else im
        re = re - 256 if re > 127 else re
        a[k] = math.sqrt(re * re + im * im)
    return a


def turbulencia(a):
    """σ/μ de las amplitudes entre subportadoras: no le afecta la ganancia del receptor."""
    s = sq = 0.0
    for k in SEL:
        s += a[k]
        sq += a[k] * a[k]
    m = s / len(SEL)
    if m < 1e-9:
        return 0.0
    v = sq / len(SEL) - m * m
    return math.sqrt(v if v > 0 else 0) / m


def mediana(v):
    v = sorted(v)
    n = len(v)
    return v[n // 2] if n & 1 else 0.5 * (v[n // 2 - 1] + v[n // 2])


def hampel(buf, x, umbral=3.0):
    m = mediana(buf)
    mad = 1.4826 * mediana([abs(b - m) for b in buf])
    if mad < 1e-9:
        return x
    return m if abs(x - m) > umbral * mad else x


def varianza(v):
    if len(v) < 2:
        return 0.0
    m = sum(v) / len(v)
    return sum((x - m) ** 2 for x in v) / (len(v) - 1)


class Detector:
    def __init__(self):
        self.ema = [0.0] * 64
        self.ema_n = 0
        self.base = [0.0] * 64
        self.win = []
        self.hampel = []
        self.paquetes = 0
        self.calibrado = False
        self.umbral_m = self.umbral_p = 0.0
        self.m = self.p = 0.0
        self.calibrar()

    def calibrar(self):
        print("Calibrando %d s: la sala debe estar vacía." % CALIBRACION_S)
        self.estado = "calibrando"
        self.calibrado = False
        self.cal_total = max(CALIBRACION_S * RITMO, 4 * VENTANA)
        self.cal_visto = 0
        self.cal_perfil = [0.0] * 64
        self.cal_n = 0
        self.cal_m, self.cal_p = [], []
        self.mov_on = self.pres_on = False
        self.arr_m = self.aba_m = self.arr_p = self.aba_p = 0
        self.ultima = 0

    def distancia(self):
        """Cambio medio del perfil respecto al de la sala vacía."""
        dif = sum(abs(self.ema[k] - self.base[k]) for k in SEL)
        b = sum(self.base[k] for k in SEL)
        return dif / b if b > 1e-9 else 0.0

    def progreso(self):
        return 1.0 if self.calibrado else self.cal_visto / self.cal_total

    def procesar(self, a, t):
        """Un paquete. Devuelve True si cambió el estado."""
        self.paquetes += 1
        # 1. Turbulencia con filtro de Hampel (ventana de 7)
        tu = turbulencia(a)
        self.hampel.append(tu)
        if len(self.hampel) > 7:
            self.hampel.pop(0)
        if len(self.hampel) >= 3:
            tu = hampel(self.hampel, tu)
        # 2. Ventana de movimiento
        self.win.append(tu)
        if len(self.win) > VENTANA:
            self.win.pop(0)
        # 3. Perfil normalizado (media móvil exponencial)
        media = sum(a[k] for k in SEL) / len(SEL)
        if media > 1e-9:
            alfa = max(1.0 / (self.ema_n + 1), 1.0 / PERFIL)
            for k in SEL:
                p = a[k] / media
                self.ema[k] = p if self.ema_n == 0 else self.ema[k] + alfa * (p - self.ema[k])
            self.ema_n += 1
        # 4. Calibración: primera mitad, perfil de referencia; segunda, estadística
        if self.estado == "calibrando":
            self.cal_visto += 1
            mitad = self.cal_total // 2
            if self.cal_visto <= mitad:
                if media > 1e-9:
                    for k in SEL:
                        self.cal_perfil[k] += a[k] / media
                    self.cal_n += 1
                if self.cal_visto == mitad and self.cal_n:
                    for k in SEL:
                        self.base[k] = self.cal_perfil[k] / self.cal_n
                        self.ema[k] = self.base[k]
            elif self.paquetes % EVALUAR == 0 and len(self.win) == VENTANA:
                self.cal_m.append(varianza(self.win))
                self.cal_p.append(self.distancia())
            if self.cal_visto >= self.cal_total:
                self.terminar()
                return True
            return False
        if self.paquetes % EVALUAR or len(self.win) < VENTANA:
            return False
        # 5. Decisión con histéresis y retención
        self.m, self.p = varianza(self.win), self.distancia()
        self.mov_on, self.arr_m, self.aba_m = histeresis(self.mov_on, self.m > self.umbral_m, self.arr_m, self.aba_m)
        self.pres_on, self.arr_p, self.aba_p = histeresis(self.pres_on, self.p > self.umbral_p, self.arr_p, self.aba_p)
        if self.mov_on or self.pres_on:
            self.ultima = t or 1
        if self.mov_on:
            nuevo = "movimiento"
        elif self.pres_on or (self.ultima and t - self.ultima < RETENCION_MS):
            nuevo = "presencia"
        else:
            nuevo = "vacio"
        # 6. Deriva lenta del entorno, solo con la sala vacía
        if nuevo == "vacio":
            for k in SEL:
                self.base[k] += 0.0005 * EVALUAR * (self.ema[k] - self.base[k])
        cambio = nuevo != self.estado
        self.estado = nuevo
        return cambio

    def terminar(self):
        def media_desv(v):
            n = len(v) or 1
            m = sum(v) / n
            var = sum(x * x for x in v) / n - m * m
            return m, math.sqrt(var if var > 0 else 0)

        mm, sm = media_desv(self.cal_m)
        mp, sp = media_desv(self.cal_p)
        self.umbral_m = max(MIN_MOV, mm + K_MOV * sm)
        self.umbral_p = max(MIN_PRES, mp + K_PRES * sp)
        self.calibrado = True
        self.estado = "vacio"
        print("Calibrado: umbral movimiento %.3g, presencia %.4f" % (self.umbral_m, self.umbral_p))


def histeresis(on, hit, arriba, abajo):
    if hit:
        abajo, arriba = 0, arriba + 1
        if not on and arriba >= ON:
            on = True
    else:
        arriba, abajo = 0, abajo + 1
        if on and abajo >= OFF:
            on = False
    return on, arriba, abajo


wlan = network.WLAN(network.STA_IF)
wlan.active(True)


def conectar():
    if wlan.isconnected():
        return
    print("Conectando a", SSID)
    wlan.connect(SSID, CLAVE)
    while not wlan.isconnected():
        time.sleep_ms(250)
    print("Conectado: IP", wlan.ifconfig()[0], "RSSI", wlan.status("rssi"), "dBm")


conectar()
wlan.csi_enable(RITMO)
det = Detector()
ultimo, orden = 0, ""
while True:
    r = wlan.csi_read()
    if r is None:
        conectar()
        continue
    buf, rssi, t = r
    if det.procesar(amplitudes(buf), t):
        print("estado:", det.estado)
    e = det.estado
    led.value((t // 250) % 2 if e == "movimiento" else (t // 100) % 2 if e == "calibrando" else e == "presencia")
    if t - ultimo >= 1000:
        ultimo = t
        print(json.dumps({"t": t, "estado": e, "mov": det.m, "umbral_mov": det.umbral_m, "pres": round(det.p, 4),
                          "umbral_pres": round(det.umbral_p, 4), "rssi": rssi, "cal": round(det.progreso(), 2)}))
    while consola.any():
        c = consola.read(1).decode()
        if c in "\r\n":
            if orden == "calibrar":
                det.calibrar()
            orden = ""
        else:
            orden += c
`;
