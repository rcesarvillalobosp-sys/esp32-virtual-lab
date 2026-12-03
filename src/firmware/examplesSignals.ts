/**
 * Programas de ejemplo de la fase 5 (señales en el tiempo, temporizadores e interrupciones).
 */

/* ═════════════════════ DAC por PWM con filtro RC (proyecto completo) ═════════════════════ */

export const PWM_DAC_PY = String.raw`# DAC por PWM: PWM de 5 kHz + filtro RC = tensión analógica, generada por interrupción
#
# Cableado (ejemplo "DAC por PWM con filtro RC"):
#   GPIO25 (PWM) -> R1 10 kΩ -> nodo VOUT -> C1 1 µF -> GND
#   VOUT -> GPIO34 (ADC1_CH6, solo entrada) para medir la salida
#   GPIO2  -> LED azul de la placa: cambia en cada interrupción (se ve en el analizador)
#   GPIO17 (TX2) -> telemetría a 115200 baudios (se decodifica en el analizador)
#
# Frecuencia de corte del filtro: fc = 1 / (2π·R·C) ≈ 15,9 Hz.
# Rizado a 5 kHz: ΔV ≈ 3,3·D·(1−D) / (f·R·C) ≤ 16,5 mV (máximo con D = 50 %).
from machine import Pin, PWM, ADC, Timer, UART
import math
import time

F_PWM = 5000          # Hz: muy por encima de fc para que el rizado sea pequeño
F_MUESTREO = 100      # Hz: interrupción del temporizador (actualiza la consigna)
F_SENO = 0.25         # Hz: frecuencia de la senoidal generada
V_MED = 1.65          # V: nivel medio de la senoidal
V_AMP = 1.2           # V: amplitud de la senoidal
VCC = 3.3

pwm = PWM(Pin(25), freq=F_PWM, duty_u16=0)
adc = ADC(Pin(34))
adc.atten(ADC.ATTN_11DB)
marca = Pin(2, Pin.OUT, value=0)
uart = UART(2, baudrate=115200, tx=17, rx=16)

fase = 0.0
consigna = V_MED
muestras = 0


def tension_a_duty(v):
    """Ciclo de trabajo (0..65535) para obtener la tensión media v: v = D·VCC."""
    d = max(0.0, min(1.0, v / VCC))
    return int(d * 65535)


def on_timer(t):
    """Interrupción a F_MUESTREO: avanza la fase y fija el nuevo ciclo de trabajo."""
    global fase, consigna, muestras
    marca.toggle()                      # pulso visible en el analizador lógico
    fase += 2 * math.pi * F_SENO / F_MUESTREO
    if fase > 2 * math.pi:
        fase -= 2 * math.pi
    consigna = V_MED + V_AMP * math.sin(fase)
    pwm.duty_u16(tension_a_duty(consigna))
    muestras += 1


def medir_salida():
    """Tensión del nodo VOUT con el ADC calibrado (V)."""
    return adc.read_uv() / 1e6


tim = Timer(0)
tim.init(freq=F_MUESTREO, mode=Timer.PERIODIC, callback=on_timer)

print("t_ms,consigna_V,vout_V,error_mV,duty_pct")
t0 = time.ticks_ms()
while True:
    time.sleep_ms(200)
    v = medir_salida()
    d = pwm.duty_u16() * 100 / 65535
    linea = "%d,%.3f,%.3f,%.1f,%.1f" % (time.ticks_diff(time.ticks_ms(), t0), consigna, v, (v - consigna) * 1000, d)
    print(linea)
    uart.write(linea + "\n")           # telemetría por UART2 (TX = GPIO17)
`;

export const PWM_DAC_INO = `// DAC por PWM (Arduino): PWM de 5 kHz en GPIO25 + RC, consigna senoidal por interrupción
// de temporizador hardware a 100 Hz, medida con el ADC en GPIO34 y telemetría por Serial2.
const int PIN_PWM = 25, PIN_ADC = 34, PIN_MARCA = 2;
const float VCC = 3.3, V_MED = 1.65, V_AMP = 1.2, F_SENO = 0.25;
const int F_MUESTREO = 100, BITS = 10;

hw_timer_t* tim = nullptr;
volatile float consigna = V_MED;
volatile float fase = 0;

void IRAM_ATTR onTimer() {
  digitalWrite(PIN_MARCA, !digitalRead(PIN_MARCA));
  fase += 2 * PI * F_SENO / F_MUESTREO;
  if (fase > 2 * PI) fase -= 2 * PI;
  consigna = V_MED + V_AMP * sin(fase);
  ledcWrite(PIN_PWM, (uint32_t)(constrain(consigna / VCC, 0.0, 1.0) * ((1 << BITS) - 1)));
}

void setup() {
  Serial.begin(115200);
  Serial2.begin(115200);
  pinMode(PIN_MARCA, OUTPUT);
  ledcAttach(PIN_PWM, 5000, BITS);
  tim = timerBegin(1000000);                 // contador a 1 MHz
  timerAttachInterrupt(tim, &onTimer);
  timerAlarm(tim, 1000000 / F_MUESTREO, true, 0);
  Serial.println("t_ms,consigna_V,vout_V");
}

void loop() {
  delay(200);
  float v = analogReadMilliVolts(PIN_ADC) / 1000.0;
  Serial.printf("%lu,%.3f,%.3f\\n", millis(), consigna, v);
  Serial2.printf("%.3f,%.3f\\n", consigna, v);
}
`;

/* ═════════════════════ Ejemplos cortos ═════════════════════ */

export const TIMER_IRQ_PY = String.raw`# Temporizador e interrupción de pin
# Un Timer parpadea el LED de GPIO2 cada 250 ms; un pulsador o una señal en GPIO4
# (con pull-up) cuenta los flancos de bajada.
from machine import Pin, Timer
import time

led = Pin(2, Pin.OUT)
pulsos = 0


def parpadeo(t):
    led.toggle()


def contar(p):
    global pulsos
    pulsos += 1


Timer(0).init(period=250, mode=Timer.PERIODIC, callback=parpadeo)
Pin(4, Pin.IN, Pin.PULL_UP).irq(handler=contar, trigger=Pin.IRQ_FALLING)

while True:
    time.sleep(1)
    print("flancos en GPIO4:", pulsos)
`;

export const TIMER_IRQ_INO = `// Temporizador hardware e interrupción de pin (API arduino-esp32 3.x)
volatile uint32_t pulsos = 0;
hw_timer_t* tim = nullptr;

void IRAM_ATTR parpadeo() { digitalWrite(2, !digitalRead(2)); }
void IRAM_ATTR contar() { pulsos++; }

void setup() {
  Serial.begin(115200);
  pinMode(2, OUTPUT);
  pinMode(4, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(4), contar, FALLING);
  tim = timerBegin(1000000);
  timerAttachInterrupt(tim, &parpadeo);
  timerAlarm(tim, 250000, true, 0);   // 250 ms
}

void loop() {
  delay(1000);
  Serial.printf("flancos en GPIO4: %u\\n", pulsos);
}
`;
