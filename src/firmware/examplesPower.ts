/** Programas de ejemplo de la fase 6 (potencia y motores). */

export const MOTOR_PY = String.raw`# Control de velocidad de un motor DC con PWM, MOSFET y diodo de rueda libre
#
# Cableado (ejemplo "Motor DC por PWM"):
#   GPIO25 -> 220 Ω -> puerta del IRLZ44N (10 kΩ de puerta a GND)
#   Motor entre +6 V (fuente de laboratorio) y el drenador; fuente del MOSFET a GND
#   1N4007 en paralelo con el motor (cátodo a +6 V): rueda libre
#   Potenciómetro (cursor) -> GPIO34: consigna de velocidad
#   GND de la fuente unido a GND del ESP32
from machine import Pin, PWM, ADC
import time

F_PWM = 20000        # Hz: por encima del oído (sin pitido) y ≫ 1/τ eléctrico del motor
ZONA_MUERTA = 0.08   # por debajo, el motor no vence el rozamiento: se apaga
PASO_RAMPA = 0.02    # máximo cambio de ciclo cada 20 ms (arranque suave, menos pico de corriente)

pwm = PWM(Pin(25), freq=F_PWM, duty_u16=0)
pot = ADC(Pin(34))
pot.atten(ADC.ATTN_11DB)


def leer_consigna():
    """Consigna de 0 a 1 según el giro del potenciómetro."""
    c = pot.read_u16() / 65535
    return 0.0 if c < ZONA_MUERTA else c


def rampa(actual, objetivo, paso):
    """Acerca el ciclo de trabajo a la consigna sin saltos mayores que 'paso'."""
    if objetivo > actual + paso:
        return actual + paso
    if objetivo < actual - paso:
        return actual - paso
    return objetivo


duty = 0.0
n = 0
print("t_ms,consigna_pct,duty_pct")
t0 = time.ticks_ms()
while True:
    duty = rampa(duty, leer_consigna(), PASO_RAMPA)
    pwm.duty_u16(int(duty * 65535))
    n += 1
    if n % 25 == 0:                       # cada 0,5 s
        print("%d,%.0f,%.0f" % (time.ticks_diff(time.ticks_ms(), t0), leer_consigna() * 100, duty * 100))
    time.sleep_ms(20)
`;

export const MOTOR_INO = `// Control de velocidad de un motor DC (Arduino): PWM de 20 kHz en GPIO25 sobre un IRLZ44N,
// consigna con el potenciómetro de GPIO34 y arranque suave.
const int PIN_PWM = 25, PIN_POT = 34, BITS = 10;
const float ZONA_MUERTA = 0.08, PASO = 0.02;
float duty = 0;

void setup() {
  Serial.begin(115200);
  ledcAttach(PIN_PWM, 20000, BITS);
}

void loop() {
  float c = analogRead(PIN_POT) / 4095.0;
  if (c < ZONA_MUERTA) c = 0;
  duty += constrain(c - duty, -PASO, PASO);
  ledcWrite(PIN_PWM, (uint32_t)(duty * ((1 << BITS) - 1)));
  static int n = 0;
  if (++n % 25 == 0) Serial.printf("%lu,%.0f,%.0f\\n", millis(), c * 100, duty * 100);
  delay(20);
}
`;

/* ═════════════════════ Motor paso a paso ═════════════════════ */

export const STEPPER_PY = String.raw`# Motor paso a paso 28BYJ-48 con driver ULN2003, en medio paso
#
# Cableado (ejemplo "Motor paso a paso"):
#   IN1..IN4 del ULN2003 -> GPIO19, GPIO18, GPIO5, GPIO17
#   + del ULN2003 -> VIN (5 V del USB), − -> GND
# Una vuelta del eje = 64 medios pasos por vuelta del rotor × reductora 63,68 ≈ 4076.
from machine import Pin
import time

PINES = (19, 18, 5, 17)            # IN1..IN4 = bobinas A..D
MEDIO_PASO = (
    (1, 0, 0, 0), (1, 1, 0, 0), (0, 1, 0, 0), (0, 1, 1, 0),
    (0, 0, 1, 0), (0, 0, 1, 1), (0, 0, 0, 1), (1, 0, 0, 1),
)
MEDIOS_PASOS_VUELTA = 4076
T_PASO_US = 2000                   # 500 medios pasos/s ≈ 7,4 rpm (el motor admite ≈ 830/s)

bobinas = [Pin(p, Pin.OUT, value=0) for p in PINES]
posicion = 0                       # medios pasos desde el arranque


def aplicar(i):
    """Energiza las bobinas del medio paso i (módulo 8)."""
    for b, v in zip(bobinas, MEDIO_PASO[i % 8]):
        b.value(v)


def mover(medios_pasos, t_us=T_PASO_US):
    """Avanza (positivo) o retrocede (negativo) un número de medios pasos."""
    global posicion
    d = 1 if medios_pasos > 0 else -1
    for _ in range(abs(medios_pasos)):
        posicion += d
        aplicar(posicion)
        time.sleep_us(t_us)


def grados(g):
    """Medios pasos para girar g grados el eje de salida."""
    return round(g * MEDIOS_PASOS_VUELTA / 360)


def soltar():
    """Apaga las bobinas: el motor deja de consumir (≈ 160 mA) y de calentarse."""
    for b in bobinas:
        b.value(0)


aplicar(0)
time.sleep_ms(50)
while True:
    mover(grados(90))
    print("posición: %d medios pasos = %.1f°" % (posicion, posicion * 360 / MEDIOS_PASOS_VUELTA))
    time.sleep_ms(500)
    mover(grados(-90))
    print("posición: %d medios pasos = %.1f°" % (posicion, posicion * 360 / MEDIOS_PASOS_VUELTA))
    time.sleep_ms(500)
    # Demasiado rápido: 0,3 ms por medio paso (más el tiempo de cada iteración del bucle).
    # El rotor no sigue (máx. ≈ 830 medios pasos/s) y pierde pasos, pero el contador del programa
    # sí avanza: así se desajusta un sistema en lazo abierto. El intérprete del laboratorio es más
    # lento que un ESP32 real, así que cada paso dura algo más de lo pedido (lo mide el analizador).
    mover(grados(45), t_us=300)
    print("tras el giro rápido el programa cree estar en %.1f°" % (posicion * 360 / MEDIOS_PASOS_VUELTA))
    soltar()
    time.sleep(2)
`;

export const L298_PY = String.raw`# Motor DC con puente en H L298N: sentido con IN1/IN2 y velocidad con PWM en ENA
#   ENA -> GPIO25, IN1 -> GPIO26, IN2 -> GPIO27, motor en OUT1/OUT2, VS = 9 V, GND común
from machine import Pin, PWM
import time

ena = PWM(Pin(25), freq=1000, duty_u16=0)
in1 = Pin(26, Pin.OUT, value=0)
in2 = Pin(27, Pin.OUT, value=0)


def motor(velocidad):
    """velocidad de −1 (atrás) a 1 (adelante); 0 frena (IN1 = IN2)."""
    in1.value(1 if velocidad > 0 else 0)
    in2.value(1 if velocidad < 0 else 0)
    ena.duty_u16(int(min(1, abs(velocidad)) * 65535))


while True:
    for v in (0.5, 1, 0, -0.5, -1, 0):
        motor(v)
        print("velocidad", v)
        time.sleep(2)
`;
