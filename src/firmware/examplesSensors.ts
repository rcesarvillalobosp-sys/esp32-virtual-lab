/**
 * Programas de ejemplo de la fase 4 (sensores y actuadores). Cada uno indica en su cabecera el
 * cableado que espera; los valores que leen salen del ambiente del banco y del circuito.
 */

/* ═════════════════════ Estación meteorológica (proyecto completo) ═════════════════════ */

export const WEATHER_PY = String.raw`# Estación meteorológica con control de ventilación y alarma de humedad
#
# Cableado (ejemplo "Estación meteorológica"):
#   DHT22  OUT -> GPIO4        (pull-up de 10 kΩ en el módulo)
#   BH1750 SDA -> GPIO21, SCL -> GPIO22, dirección 0x23 (ADDR al aire)
#   OLED   SDA -> GPIO21, SCL -> GPIO22, dirección 0x3C
#   Relé   IN  -> GPIO26  (bobina desde VIN = 5 V; sus contactos encienden el LED "ventilador")
#   Zumbador +  -> GPIO25
#
# Salida serie en CSV: t_ms,temp_c,hum_pct,lux,ventilador,alarma
from machine import Pin, I2C
import time
import dht
import ssd1306

# ── Parámetros de control ─────────────────────────────────────────────
T_ON = 28.0        # °C: enciende la ventilación por encima de este valor
T_OFF = 26.0       # °C: la apaga por debajo (histéresis de 2 °C)
HUM_ALARMA = 80.0  # %HR: alarma acústica por encima de este valor
PERIODO_MS = 2000  # el DHT22 no admite lecturas más rápidas que cada 2 s

BH1750_ADDR = 0x23
BH1750_ON = 0x01
BH1750_CONT_H = 0x10   # modo continuo de alta resolución (1 lx, 120 ms)

# ── Periféricos ───────────────────────────────────────────────────────
i2c = I2C(0, scl=Pin(22), sda=Pin(21), freq=400000)
sensor = dht.DHT22(Pin(4))
rele = Pin(26, Pin.OUT, value=0)
zumbador = Pin(25, Pin.OUT, value=0)


def iniciar_bh1750():
    """Enciende el BH1750 y lo deja midiendo en continuo. Devuelve False si no responde."""
    try:
        i2c.writeto(BH1750_ADDR, bytes([BH1750_ON]))
        i2c.writeto(BH1750_ADDR, bytes([BH1750_CONT_H]))
        return True
    except OSError:
        return False


def leer_lux():
    """Iluminación en lux (cuenta de 16 bits / 1,2), o None si el sensor no está en el bus."""
    try:
        d = i2c.readfrom(BH1750_ADDR, 2)
    except OSError:
        return None
    return (d[0] << 8 | d[1]) / 1.2


def leer_dht():
    """(temperatura °C, humedad %HR) o (None, None) si el DHT22 no contesta."""
    try:
        sensor.measure()
        return sensor.temperature(), sensor.humidity()
    except OSError:
        return None, None


def controlar_ventilacion(temp, encendida):
    """Control todo/nada con histéresis: devuelve el nuevo estado del relé."""
    if temp is None:
        return False            # sin medida, por seguridad se apaga
    if temp >= T_ON:
        return True
    if temp <= T_OFF:
        return False
    return encendida            # entre T_OFF y T_ON se mantiene


def pitar(veces=3, ms=80):
    """Tres pitidos cortos con el zumbador activo."""
    for _ in range(veces):
        zumbador.on()
        time.sleep_ms(ms)
        zumbador.off()
        time.sleep_ms(ms)


def dibujar(oled, temp, hum, lux, vent, alarma):
    """Pantalla: cabecera, tres medidas y una barra con el estado de los actuadores."""
    oled.fill(0)
    oled.fill_rect(0, 0, 128, 11, 1)
    oled.text("ESTACION ESP32", 8, 2, 0)
    oled.text("T  " + ("--.-" if temp is None else "%.1f C" % temp), 0, 16)
    oled.text("HR " + ("--.-" if hum is None else "%.1f %%" % hum), 0, 28)
    oled.text("L  " + ("----" if lux is None else "%d lx" % lux), 0, 40)
    oled.hline(0, 52, 128, 1)
    oled.text("VENT " + ("ON " if vent else "OFF"), 0, 55)
    if alarma:
        oled.text("HR!", 100, 55)
    oled.show()


try:
    oled = ssd1306.SSD1306_I2C(128, 64, i2c, addr=0x3C)
except OSError:
    oled = None
    print("# OLED no encontrada en 0x3C: revise SDA/SCL y su alimentación")

print("# Dispositivos I2C:", [hex(a) for a in i2c.scan()])
if not iniciar_bh1750():
    print("# BH1750 no responde en 0x23")
time.sleep_ms(180)              # primera conversión del BH1750
print("t_ms,temp_c,hum_pct,lux,ventilador,alarma")

ventilacion = False
t0 = time.ticks_ms()
while True:
    temp, hum = leer_dht()
    lux = leer_lux()
    ventilacion = controlar_ventilacion(temp, ventilacion)
    rele.value(1 if ventilacion else 0)
    alarma = hum is not None and hum > HUM_ALARMA

    print("%d,%s,%s,%s,%d,%d" % (
        time.ticks_diff(time.ticks_ms(), t0),
        "" if temp is None else "%.1f" % temp,
        "" if hum is None else "%.1f" % hum,
        "" if lux is None else "%d" % lux,
        ventilacion, alarma))
    if oled:
        dibujar(oled, temp, hum, lux, ventilacion, alarma)
    if alarma:
        pitar()
    time.sleep_ms(PERIODO_MS)
`;

/** Versión Arduino de la estación (sin pantalla: la biblioteca de Adafruit no está incluida). */
export const WEATHER_INO = String.raw`// Estación meteorológica (Arduino): DHT22 en GPIO4, BH1750 por I2C (21/22),
// relé en GPIO26 con histéresis y zumbador en GPIO25. Salida CSV por el puerto serie.
#include <Wire.h>
#include <DHT.h>

const int PIN_DHT = 4, PIN_RELE = 26, PIN_ZUMB = 25;
const uint8_t BH1750_ADDR = 0x23;
const float T_ON = 28.0, T_OFF = 26.0, HUM_ALARMA = 80.0;

DHT dht(PIN_DHT, DHT22);
bool ventilacion = false;

// Enciende el BH1750 en modo continuo de alta resolución.
bool iniciarBh1750() {
  Wire.beginTransmission(BH1750_ADDR);
  Wire.write(0x01);
  Wire.write(0x10);
  return Wire.endTransmission() == 0;
}

// Lux (cuenta / 1,2) o -1 si el sensor no contesta.
float leerLux() {
  if (Wire.requestFrom(BH1750_ADDR, (uint8_t)2) != 2) return -1;
  uint16_t c = (Wire.read() << 8) | Wire.read();
  return c / 1.2;
}

// Todo/nada con histéresis.
bool controlarVentilacion(float t, bool on) {
  if (isnan(t)) return false;
  if (t >= T_ON) return true;
  if (t <= T_OFF) return false;
  return on;
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_RELE, OUTPUT);
  pinMode(PIN_ZUMB, OUTPUT);
  Wire.begin(21, 22);
  dht.begin();
  if (!iniciarBh1750()) Serial.println("# BH1750 no responde");
  delay(180);
  Serial.println("t_ms,temp_c,hum_pct,lux,ventilador,alarma");
}

void loop() {
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  float lux = leerLux();
  ventilacion = controlarVentilacion(t, ventilacion);
  digitalWrite(PIN_RELE, ventilacion ? HIGH : LOW);
  bool alarma = !isnan(h) && h > HUM_ALARMA;
  Serial.printf("%lu,%.1f,%.1f,%.0f,%d,%d\n", millis(), t, h, lux, ventilacion, alarma);
  if (alarma) {
    for (int i = 0; i < 3; i++) { digitalWrite(PIN_ZUMB, HIGH); delay(80); digitalWrite(PIN_ZUMB, LOW); delay(80); }
  }
  delay(2000);
}
`;

/* ═════════════════════ Ejemplos cortos ═════════════════════ */

export const SERVO_PY = String.raw`# Barrido de un servo SG90 con PWM a 50 Hz en GPIO13
# SIG -> GPIO13, VCC -> VIN (5 V), GND -> GND
from machine import Pin, PWM
import time

PERIODO_US = 20000          # 50 Hz
servo = PWM(Pin(13), freq=50)


def angulo(grados):
    """Posiciona el servo: 0° = 500 µs, 180° = 2400 µs."""
    us = 500 + (2400 - 500) * grados / 180
    servo.duty_u16(int(us / PERIODO_US * 65535))


while True:
    for g in (0, 45, 90, 135, 180, 90):
        angulo(g)
        print("servo a", g, "grados")
        time.sleep_ms(600)
`;

export const SERVO_INO = `// Barrido de un servo SG90 en GPIO13 con la biblioteca ESP32Servo
#include <ESP32Servo.h>

Servo servo;

void setup() {
  Serial.begin(115200);
  servo.attach(13, 500, 2400);   // pin, pulso de 0° y de 180° (µs)
}

void loop() {
  int pasos[] = {0, 45, 90, 135, 180, 90};
  for (int g : pasos) {
    servo.write(g);
    Serial.printf("servo a %d grados\\n", g);
    delay(600);
  }
}
`;

export const SONAR_PY = String.raw`# Distancia con el HC-SR04: TRIG -> GPIO5, ECHO -> divisor 1k/2k -> GPIO18, VCC -> VIN
from machine import Pin, time_pulse_us
import time

trig = Pin(5, Pin.OUT, value=0)
echo = Pin(18, Pin.IN)


def medir_cm(temp_c=22.0):
    """Lanza un disparo de 10 µs y convierte el eco en distancia (velocidad del sonido según T)."""
    trig.on()
    time.sleep_us(10)
    trig.off()
    t = time_pulse_us(echo, 1, 30000)      # ida y vuelta, máx. ≈ 5 m
    if t < 0:
        return None                         # sin eco (fuera de rango o sin alimentación)
    v = 331.3 + 0.606 * temp_c              # m/s
    return t * v / 2 / 10000                # µs · m/s → cm


while True:
    d = medir_cm()
    print("sin eco" if d is None else "distancia = %.1f cm" % d)
    time.sleep_ms(200)
`;

export const LDR_PY = String.raw`# Nivel de luz con una LDR en divisor: 3V3 -> LDR -> GPIO34 -> 10 kΩ -> GND
from machine import ADC, Pin
import time

R_FIJA = 10000
adc = ADC(Pin(34))
adc.atten(ADC.ATTN_11DB)


def resistencia_ldr():
    """R de la LDR a partir de la tensión del divisor: R = R_fija · (Vcc − V) / V."""
    v = adc.read_uv() / 1e6
    if v <= 0.01:
        return None
    return R_FIJA * (3.3 - v) / v


while True:
    r = resistencia_ldr()
    print("V =", adc.read_uv() // 1000, "mV  R_LDR =", "∞" if r is None else "%d Ω" % r)
    time.sleep_ms(500)
`;

export const TMP36_PY = String.raw`# Temperatura con un TMP36: +Vs -> 3V3, Vout -> GPIO35, GND -> GND
from machine import ADC, Pin
import time

adc = ADC(Pin(35))
adc.atten(ADC.ATTN_11DB)


def temperatura_c(muestras=16):
    """Promedia el ADC y aplica T = (V − 0,5 V) / 10 mV/°C (TMP36; para LM35: V / 10 mV)."""
    uv = sum(adc.read_uv() for _ in range(muestras)) / muestras
    return (uv / 1e6 - 0.5) / 0.01


while True:
    print("T = %.1f °C" % temperatura_c())
    time.sleep(1)
`;
