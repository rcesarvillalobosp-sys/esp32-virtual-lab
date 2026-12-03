/**
 * Protocolo "puente" entre el laboratorio y un ESP32 real conectado por USB (Web Serial).
 *
 * El ESP32 real ejecuta BRIDGE_PY (MicroPython). Texto, una orden por línea, 115200 baudios:
 *
 *   ?                     → "LAB-BRIDGE 1 <plataforma>"         identificación
 *   W <gpio> <0|1>        → "ok W <gpio> <v>"                   salida digital
 *   R <gpio>              → "r <gpio> <0|1>"                    entrada digital
 *   A <gpio>              → "a <gpio> <mV>"                     ADC calibrado (atenuación 11 dB)
 *   P <gpio> <f> <duty>   → "ok P <gpio> <f> <duty>"            PWM (duty de 0 a 1023)
 *   X <gpio>              → "ok X <gpio>"                       libera el pin (entrada)
 *
 * Los errores vuelven como "err <motivo>". El firmware puente rechaza los pines de la flash y los
 * de solo entrada para salida, igual que el laboratorio.
 */

export type BridgeCommand =
  | { op: 'hello' }
  | { op: 'write'; gpio: number; value: 0 | 1 }
  | { op: 'read'; gpio: number }
  | { op: 'adc'; gpio: number }
  | { op: 'pwm'; gpio: number; freq: number; duty: number }
  | { op: 'release'; gpio: number };

export type BridgeReply =
  | { kind: 'hello'; version: number; platform: string }
  | { kind: 'ok'; op: string; args: number[] }
  | { kind: 'read'; gpio: number; value: 0 | 1 }
  | { kind: 'adc'; gpio: number; mv: number }
  | { kind: 'error'; text: string }
  | { kind: 'other'; text: string };

export function encode(c: BridgeCommand): string {
  switch (c.op) {
    case 'hello':
      return '?\n';
    case 'write':
      return `W ${c.gpio} ${c.value}\n`;
    case 'read':
      return `R ${c.gpio}\n`;
    case 'adc':
      return `A ${c.gpio}\n`;
    case 'pwm':
      return `P ${c.gpio} ${Math.round(c.freq)} ${Math.max(0, Math.min(1023, Math.round(c.duty * 1023)))}\n`;
    case 'release':
      return `X ${c.gpio}\n`;
  }
}

export function parse(line: string): BridgeReply {
  const t = line.trim();
  let m = /^LAB-BRIDGE (\d+) (.+)$/.exec(t);
  if (m) return { kind: 'hello', version: Number(m[1]), platform: m[2] };
  m = /^r (\d+) ([01])$/.exec(t);
  if (m) return { kind: 'read', gpio: Number(m[1]), value: Number(m[2]) as 0 | 1 };
  m = /^a (\d+) (\d+)$/.exec(t);
  if (m) return { kind: 'adc', gpio: Number(m[1]), mv: Number(m[2]) };
  m = /^ok ([A-Z]) ?(.*)$/.exec(t);
  if (m) return { kind: 'ok', op: m[1], args: m[2].split(/\s+/).filter(Boolean).map(Number) };
  m = /^err (.*)$/.exec(t);
  if (m) return { kind: 'error', text: m[1] };
  return { kind: 'other', text: t };
}

/** Separa un flujo de texto en líneas completas (el resto queda pendiente). */
export function splitLines(buffer: string): { lines: string[]; rest: string } {
  const parts = buffer.split(/\r?\n/);
  const rest = parts.pop() ?? '';
  return { lines: parts.filter((l) => l.length), rest };
}

/**
 * Traduce un cambio de GPIO del firmware del laboratorio a una orden del puente (modo espejo):
 * salidas y PWM se replican en la placa real; entradas liberan el pin.
 */
export function mirrorCommand(gpio: number, s: { mode: string; level?: 0 | 1; freq?: number; duty?: number }): BridgeCommand {
  if (s.mode === 'output') return { op: 'write', gpio, value: s.level ?? 0 };
  if (s.mode === 'pwm') return { op: 'pwm', gpio, freq: s.freq ?? 1000, duty: s.duty ?? 0 };
  return { op: 'release', gpio };
}

/** Firmware puente para el ESP32 real (cópielo como main.py con Thonny o mpremote). */
export const BRIDGE_PY = String.raw`# Puente ESP32 Virtual Lab ↔ ESP32 real (MicroPython). Guárdelo como main.py.
# Protocolo de texto por USB a 115200 baudios: ?, W g v, R g, A g, P g f duty, X g
import sys, select
from machine import Pin, PWM, ADC

FLASH = {6, 7, 8, 9, 10, 11}
SOLO_ENTRADA = {34, 35, 36, 37, 38, 39}
pwms = {}


def liberar(g):
    if g in pwms:
        pwms.pop(g).deinit()
    Pin(g, Pin.IN)


def orden(linea):
    p = linea.split()
    if not p:
        return None
    c = p[0]
    if c == "?":
        return "LAB-BRIDGE 1 " + sys.platform
    g = int(p[1])
    if g in FLASH:
        return "err GPIO%d está unido a la flash" % g
    if c == "W":
        if g in SOLO_ENTRADA:
            return "err GPIO%d es solo entrada" % g
        if g in pwms:
            pwms.pop(g).deinit()
        Pin(g, Pin.OUT).value(int(p[2]))
        return "ok W %d %d" % (g, int(p[2]))
    if c == "R":
        return "r %d %d" % (g, Pin(g, Pin.IN).value())
    if c == "A":
        a = ADC(Pin(g))
        a.atten(ADC.ATTN_11DB)
        return "a %d %d" % (g, a.read_uv() // 1000)
    if c == "P":
        if g in SOLO_ENTRADA:
            return "err GPIO%d es solo entrada" % g
        f, d = int(p[2]), int(p[3])
        if g not in pwms:
            pwms[g] = PWM(Pin(g))
        pwms[g].freq(f)
        pwms[g].duty(d)
        return "ok P %d %d %d" % (g, f, d)
    if c == "X":
        liberar(g)
        return "ok X %d" % g
    return "err orden desconocida: " + c


poll = select.poll()
poll.register(sys.stdin, select.POLLIN)
print("LAB-BRIDGE 1 " + sys.platform)
buf = ""
while True:
    if poll.poll(100):
        ch = sys.stdin.read(1)
        if ch in "\r\n":
            if buf:
                try:
                    r = orden(buf)
                except Exception as e:
                    r = "err " + str(e)
                if r:
                    print(r)
            buf = ""
        else:
            buf += ch
`;
