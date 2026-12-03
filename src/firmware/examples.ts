import { SPIDER_INO } from './examplesRobot';
import type { FirmwareLanguage, FirmwareSource } from '../core/types';
import { LDR_PY, SERVO_INO, SERVO_PY, SONAR_PY, TMP36_PY, WEATHER_INO, WEATHER_PY } from './examplesSensors';

export { WEATHER_INO, WEATHER_PY };
import { PWM_DAC_INO, PWM_DAC_PY, TIMER_IRQ_INO, TIMER_IRQ_PY } from './examplesSignals';
export { PWM_DAC_INO, PWM_DAC_PY };
import { L298_PY, MOTOR_INO, MOTOR_PY, STEPPER_PY } from './examplesPower';
export { MOTOR_INO, MOTOR_PY, STEPPER_PY };
import { PRESENCE_INO, PRESENCE_PY } from './examplesPresence';
import { IOT_ACTUATOR_PY, IOT_SENSOR_INO, IOT_SENSOR_PY } from './examplesIot';
export { IOT_ACTUATOR_PY, IOT_SENSOR_INO, IOT_SENSOR_PY };

/* ═════════════════════ Programas básicos ═════════════════════ */

export const BLINK_PY = `# Parpadeo del LED azul de la placa (GPIO2)
from machine import Pin
import time

led = Pin(2, Pin.OUT)

while True:
    led.value(not led.value())   # invierte el estado
    print("LED", "encendido" if led.value() else "apagado")
    time.sleep(0.5)
`;

export const BLINK_INO = `// Parpadeo del LED azul de la placa (GPIO2)
const int LED = 2;

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
}

void loop() {
  digitalWrite(LED, HIGH);
  Serial.println("LED encendido");
  delay(500);
  digitalWrite(LED, LOW);
  Serial.println("LED apagado");
  delay(500);
}
`;

export const FADE_PY = `# Atenuación con PWM (LEDC) en GPIO2
from machine import Pin, PWM
import time

pwm = PWM(Pin(2), freq=1000, duty_u16=0)

while True:
    for d in list(range(0, 65536, 4096)) + list(range(65535, -1, -4096)):
        pwm.duty_u16(d)
        time.sleep_ms(40)
`;

export const FADE_INO = `// Atenuación con PWM (LEDC, API de arduino-esp32 3.x) en GPIO2
const int LED = 2;

void setup() {
  ledcAttach(LED, 1000, 8);   // pin, frecuencia (Hz), resolución (bits)
}

void loop() {
  for (int d = 0; d <= 255; d += 15) { ledcWrite(LED, d); delay(40); }
  for (int d = 255; d >= 0; d -= 15) { ledcWrite(LED, d); delay(40); }
}
`;

export const ADC_PY = `# Lectura analógica en GPIO34 (conecte el cursor de un potenciómetro)
from machine import ADC, Pin
import time

adc = ADC(Pin(34))
adc.atten(ADC.ATTN_11DB)        # rango de 0 a ~3,1 V

while True:
    raw = adc.read()            # 0..4095
    mv = adc.read_uv() // 1000  # tensión calibrada
    print("ADC =", raw, " ", mv, "mV")
    time.sleep_ms(250)
`;

export const ADC_INO = `// Lectura analógica en GPIO34 (conecte el cursor de un potenciómetro)
void setup() {
  Serial.begin(115200);
}

void loop() {
  int raw = analogRead(34);              // 0..4095 (12 bits, 11 dB)
  int mv = analogReadMilliVolts(34);
  Serial.printf("ADC = %4d  %4d mV\\n", raw, mv);
  delay(250);
}
`;

/* ═══════════ Proyecto: telemetría por UART con CRC-8 y ARQ ═══════════
 * Documentación completa en docs/proyectos/telemetria-uart.md
 */

/** Código común a ambos extremos del enlace: trama, CRC-8 y receptor por estados. */
export const LINK_COMMON = `
# ── Capa de enlace (común a transmisor y receptor) ───────────────────────
# Trama:  STX | TIPO | SEQ | LEN | DATOS[LEN] | CRC8
#   STX  = 0x02 (inicio de trama)
#   TIPO = 0x10 dato, 0x06 ACK, 0x15 NAK
#   SEQ  = número de secuencia 0..255
#   CRC8 = CRC-8 (polinomio 0x07) de TIPO, SEQ, LEN y DATOS
STX = 0x02
DATO = 0x10
ACK = 0x06
NAK = 0x15
MAX_LEN = 16


def crc8(datos):
    """CRC-8/SMBUS: polinomio x^8 + x^2 + x + 1 (0x07), valor inicial 0.
    Detecta todos los errores de 1 y 2 bits y las ráfagas de hasta 8 bits."""
    crc = 0
    for b in datos:
        crc ^= b
        for _ in range(8):
            crc = ((crc << 1) ^ 0x07) & 0xFF if crc & 0x80 else (crc << 1) & 0xFF
    return crc


def armar_trama(tipo, seq, datos=b""):
    """Devuelve la trama completa lista para enviar por la UART."""
    cuerpo = bytes([tipo, seq & 0xFF, len(datos)]) + datos
    return bytes([STX]) + cuerpo + bytes([crc8(cuerpo)])


class Receptor:
    """Reconstruye tramas byte a byte (máquina de estados).
    alimentar(b) devuelve None mientras la trama está incompleta, o una tupla:
      (tipo, seq, datos)   trama válida
      ("CRC", seq, None)   trama completa con CRC erróneo
      ("LEN", None, None)  longitud imposible: se descarta y se resincroniza
    """

    def __init__(self):
        self.reiniciar()

    def reiniciar(self):
        self.esperando_stx = True
        self.buf = bytearray()

    def alimentar(self, b):
        if self.esperando_stx:
            if b == STX:
                self.esperando_stx = False
                self.buf = bytearray()
            return None
        self.buf.append(b)
        if len(self.buf) == 3 and self.buf[2] > MAX_LEN:
            self.reiniciar()
            return ("LEN", None, None)
        if len(self.buf) >= 3 and len(self.buf) == 4 + self.buf[2]:
            cuerpo = bytes(self.buf[:-1])
            crc = self.buf[-1]
            self.reiniciar()
            if crc8(cuerpo) != crc:
                return ("CRC", cuerpo[1], None)
            return (cuerpo[0], cuerpo[1], cuerpo[3:])
        return None
`;

export const TELEMETRY_TX_PY = `# ════════════════════════════════════════════════════════════════════════
#  Telemetría por UART con control de errores  ·  ESTACIÓN TRANSMISORA (U1)
#  Lee un potenciómetro (GPIO34), envía el valor en tramas con CRC-8 y espera
#  confirmación (ARQ stop-and-wait): si no llega el ACK, retransmite.
#  Enlace: UART2 a 9600 baudios, TX = GPIO17, RX = GPIO16.
# ════════════════════════════════════════════════════════════════════════
from machine import Pin, ADC, UART
import time
${LINK_COMMON}
# ── Parámetros del enlace ───────────────────────────────────────────────
BAUDIOS = 9600
ESPERA_ACK_MS = 250      # espera máxima del ACK (ida y vuelta ≈ 15 ms a 9600 bd + margen)
MAX_REINTENTOS = 3       # retransmisiones antes de dar la trama por perdida
PERIODO_MS = 300         # cada cuánto se envía una muestra

uart = UART(2, baudrate=BAUDIOS, tx=17, rx=16)
adc = ADC(Pin(34))
adc.atten(ADC.ATTN_11DB)
led_tx = Pin(2, Pin.OUT)      # LED azul: encendido mientras se espera el ACK
rx = Receptor()

est = {"tramas": 0, "entregadas": 0, "perdidas": 0, "envios": 0, "nak": 0, "sin_respuesta": 0}
t_inicio = time.ticks_ms()


def esperar_respuesta(seq, espera_ms):
    """Espera un ACK o NAK con el número de secuencia dado.
    Devuelve "ACK", "NAK" o None si vence el tiempo."""
    t0 = time.ticks_ms()
    while time.ticks_diff(time.ticks_ms(), t0) < espera_ms:
        while uart.any():
            r = rx.alimentar(uart.read(1)[0])
            if r and r[0] in (ACK, NAK) and r[1] == seq:
                return "ACK" if r[0] == ACK else "NAK"
        time.sleep_ms(2)
    return None


def enviar_con_arq(seq, datos):
    """Envía una trama de datos y la retransmite hasta recibir ACK.
    Devuelve (entregada, intentos)."""
    trama = armar_trama(DATO, seq, datos)
    for intento in range(1, MAX_REINTENTOS + 2):
        est["envios"] += 1
        uart.write(trama)
        led_tx.on()
        r = esperar_respuesta(seq, ESPERA_ACK_MS)
        led_tx.off()
        if r == "ACK":
            return True, intento
        est["nak" if r == "NAK" else "sin_respuesta"] += 1
    return False, MAX_REINTENTOS + 1


def informe():
    """Imprime las estadísticas del enlace."""
    seg = time.ticks_diff(time.ticks_ms(), t_inicio) / 1000
    fer = 1 - est["entregadas"] / est["envios"] if est["envios"] else 0
    util = est["entregadas"] * 16 / seg if seg else 0
    print("── Enlace: %d tramas, %d entregadas, %d perdidas, %d envíos" % (
        est["tramas"], est["entregadas"], est["perdidas"], est["envios"]))
    print("   NAK=%d  sin respuesta=%d  FER=%.1f %%  caudal útil=%.0f bit/s" % (
        est["nak"], est["sin_respuesta"], fer * 100, util))


print("Transmisor listo: UART2 a", BAUDIOS, "baudios")
seq = 0
while True:
    valor = adc.read()                              # 0..4095
    ok, intentos = enviar_con_arq(seq, bytes([valor >> 8, valor & 0xFF]))
    est["tramas"] += 1
    est["entregadas" if ok else "perdidas"] += 1
    print("TX #%3d valor=%4d  %s  (%d intento%s)" % (
        seq, valor, "ACK" if ok else "PERDIDA", intentos, "" if intentos == 1 else "s"))
    if est["tramas"] % 10 == 0:
        informe()
    seq = (seq + 1) & 0xFF
    time.sleep_ms(PERIODO_MS)
`;

export const TELEMETRY_RX_PY = `# ════════════════════════════════════════════════════════════════════════
#  Telemetría por UART con control de errores  ·  ESTACIÓN RECEPTORA (U2)
#  Valida cada trama (CRC-8), responde ACK o NAK y muestra el valor recibido
#  como brillo de un LED (PWM en GPIO4). Detecta tramas duplicadas (ACK perdido).
#  Enlace: UART2 a 9600 baudios, TX = GPIO17, RX = GPIO16.
# ════════════════════════════════════════════════════════════════════════
from machine import Pin, PWM, UART
import time
${LINK_COMMON}
BAUDIOS = 9600

uart = UART(2, baudrate=BAUDIOS, tx=17, rx=16)
salida = PWM(Pin(4), freq=1000, duty_u16=0)   # LED externo: brillo = valor recibido
rx = Receptor()

est = {"validas": 0, "crc": 0, "duplicadas": 0, "descartadas": 0}
ultimo_seq = -1


def responder(tipo, seq):
    """Envía una confirmación (ACK) o rechazo (NAK) sin datos."""
    uart.write(armar_trama(tipo, seq))


def procesar(r):
    """Trata una trama reconstruida por el receptor."""
    global ultimo_seq
    tipo, seq, datos = r
    if tipo == "CRC":
        est["crc"] += 1
        responder(NAK, seq)
        print("RX #%3d  CRC erróneo -> NAK" % seq)
    elif tipo == "LEN":
        est["descartadas"] += 1
        print("RX trama descartada: longitud imposible (resincronizando)")
    elif tipo == DATO and len(datos) == 2:
        responder(ACK, seq)
        if seq == ultimo_seq:
            est["duplicadas"] += 1
            print("RX #%3d  duplicada (el ACK anterior se perdió)" % seq)
            return
        ultimo_seq = seq
        valor = (datos[0] << 8) | datos[1]
        salida.duty_u16(valor * 65535 // 4095)
        est["validas"] += 1
        print("RX #%3d  valor=%4d  -> LED %3d %%" % (seq, valor, valor * 100 // 4095))
        if est["validas"] % 10 == 0:
            print("── Recibidas: %d válidas, %d con CRC erróneo, %d duplicadas, %d descartadas" % (
                est["validas"], est["crc"], est["duplicadas"], est["descartadas"]))


print("Receptor listo: UART2 a", BAUDIOS, "baudios")
while True:
    if uart.any():
        for b in uart.read():
            r = rx.alimentar(b)
            if r:
                procesar(r)
    else:
        time.sleep_ms(2)
`;

export interface FirmwareExample {
  id: string;
  title: string;
  language: FirmwareLanguage;
  code: string;
}

export const FIRMWARE_EXAMPLES: FirmwareExample[] = [
  { id: 'blink-py', title: 'Parpadeo (GPIO2)', language: 'micropython', code: BLINK_PY },
  { id: 'fade-py', title: 'Atenuación PWM', language: 'micropython', code: FADE_PY },
  { id: 'adc-py', title: 'Lectura del ADC', language: 'micropython', code: ADC_PY },
  { id: 'tx-py', title: 'Telemetría: transmisor', language: 'micropython', code: TELEMETRY_TX_PY },
  { id: 'rx-py', title: 'Telemetría: receptor', language: 'micropython', code: TELEMETRY_RX_PY },
  { id: 'weather-py', title: 'Estación meteorológica', language: 'micropython', code: WEATHER_PY },
  { id: 'servo-py', title: 'Servo SG90 (GPIO13)', language: 'micropython', code: SERVO_PY },
  { id: 'sonar-py', title: 'Distancia HC-SR04', language: 'micropython', code: SONAR_PY },
  { id: 'ldr-py', title: 'Luz con LDR (GPIO34)', language: 'micropython', code: LDR_PY },
  { id: 'tmp36-py', title: 'Temperatura TMP36 (GPIO35)', language: 'micropython', code: TMP36_PY },
  { id: 'dac-py', title: 'DAC por PWM con filtro RC', language: 'micropython', code: PWM_DAC_PY },
  { id: 'irq-py', title: 'Timer e interrupción de pin', language: 'micropython', code: TIMER_IRQ_PY },
  { id: 'motor-py', title: 'Motor DC por PWM (MOSFET)', language: 'micropython', code: MOTOR_PY },
  { id: 'stepper-py', title: 'Paso a paso 28BYJ-48 (ULN2003)', language: 'micropython', code: STEPPER_PY },
  { id: 'iot-sensor-py', title: 'IoT: nodo sensor MQTT (DHT22)', language: 'micropython', code: IOT_SENSOR_PY },
  { id: 'iot-actuador-py', title: 'IoT: nodo actuador MQTT (termostato)', language: 'micropython', code: IOT_ACTUATOR_PY },
  { id: 'presencia-ino', title: 'IoT: presencia por Wi-Fi (CSI, Arduino)', language: 'arduino', code: PRESENCE_INO },
  { id: 'arana-ino', title: 'Robótica: robot araña (marcha, sensores e IA)', language: 'arduino', code: SPIDER_INO },
  { id: 'presencia-py', title: 'IoT: presencia por Wi-Fi (CSI, MicroPython)', language: 'micropython', code: PRESENCE_PY },
  { id: 'l298-py', title: 'Motor DC con L298N (sentido y PWM)', language: 'micropython', code: L298_PY },
  { id: 'blink-ino', title: 'Parpadeo (GPIO2)', language: 'arduino', code: BLINK_INO },
  { id: 'fade-ino', title: 'Atenuación PWM (LEDC)', language: 'arduino', code: FADE_INO },
  { id: 'adc-ino', title: 'Lectura del ADC', language: 'arduino', code: ADC_INO },
  { id: 'weather-ino', title: 'Estación meteorológica (sin OLED)', language: 'arduino', code: WEATHER_INO },
  { id: 'servo-ino', title: 'Servo SG90 (ESP32Servo)', language: 'arduino', code: SERVO_INO },
  { id: 'dac-ino', title: 'DAC por PWM con filtro RC', language: 'arduino', code: PWM_DAC_INO },
  { id: 'irq-ino', title: 'Timer hardware e interrupción', language: 'arduino', code: TIMER_IRQ_INO },
  { id: 'iot-sensor-ino', title: 'IoT: nodo sensor (WiFi + PubSubClient)', language: 'arduino', code: IOT_SENSOR_INO },
  { id: 'motor-ino', title: 'Motor DC por PWM (MOSFET)', language: 'arduino', code: MOTOR_INO },
];

export const defaultFirmware = (): FirmwareSource => ({ language: 'micropython', micropython: BLINK_PY, arduino: BLINK_INO });
