/**
 * Módulos `machine` y `time` para MicroPython, escritos en Python. Sustituyen a los del
 * puerto WebAssembly (que no tiene `machine`) y llaman a la HAL simulada (`_hal`).
 * La API sigue la del puerto ESP32 de MicroPython.
 */
export const SIM_MACHINE = String.raw`
import _hal
import _sim_sched as _sched
from binascii import hexlify as _hexlify

def _pin_id(p):
    if isinstance(p, Pin):
        return p._id
    if isinstance(p, int):
        return p
    raise TypeError("pin debe ser un entero o Pin")

def _check(err):
    if err:
        raise ValueError(err)

class Pin:
    IN = 1
    OUT = 3
    OPEN_DRAIN = 7
    PULL_DOWN = 1
    PULL_UP = 2
    PULL_HOLD = 4
    IRQ_RISING = 1
    IRQ_FALLING = 2

    def __init__(self, id, mode=-1, pull=-1, value=None, drive=None, hold=None):
        self._id = _pin_id(id)
        self._mode = None
        self._pull = None
        self.init(mode, pull, value)

    def init(self, mode=-1, pull=-1, value=None, drive=None, hold=None):
        if mode == -1 and self._mode is None and pull == -1 and value is None:
            return
        if mode != -1:
            self._mode = mode
        if pull != -1:
            self._pull = pull
        m = self._mode if self._mode is not None else Pin.IN
        if m == Pin.OUT or m == Pin.OPEN_DRAIN:
            code = 0x03
        elif self._pull == Pin.PULL_UP:
            code = 0x05
        elif self._pull == Pin.PULL_DOWN:
            code = 0x09
        else:
            code = 0x01
        _check(_hal.pin_mode(self._id, code))
        if value is not None:
            self.value(value)

    def value(self, v=None):
        if v is None:
            return _hal.digital_read(self._id)
        _hal.digital_write(self._id, 1 if v else 0)

    def __call__(self, v=None):
        return self.value(v)

    def on(self):
        self.value(1)

    def off(self):
        self.value(0)

    def toggle(self):
        self.value(0 if _hal.out_level(self._id) else 1)

    def irq(self, handler=None, trigger=3, hard=False, **kw):
        """Interrupción por flanco. Como las IRQ "soft" del puerto ESP32, el manejador se ejecuta
        entre instrucciones de Python: en el laboratorio, en cada espera (sleep*) y en ticks_*."""
        if handler is None:
            _sched.remove_irq(self)
        else:
            self._irq_handler = handler
            self._irq_trigger = trigger
            self._irq_last = _hal.digital_read(self._id)
            _sched.add_irq(self)
        return _IRQ(self)

    def __repr__(self):
        return "Pin(%d)" % self._id


class _IRQ:
    def __init__(self, pin):
        self._pin = pin

    def trigger(self):
        return getattr(self._pin, "_irq_trigger", 0)

    def flags(self):
        return getattr(self._pin, "_irq_flags", 0)


class Timer:
    """Temporizador por software con llamada periódica o única. El retardo entre el vencimiento
    y la llamada es el de una IRQ soft: el callback corre en la siguiente espera del programa."""
    ONE_SHOT = 0
    PERIODIC = 1

    def __init__(self, id=-1, **kw):
        self._id = id
        self._cb = None
        if kw:
            self.init(**kw)

    def init(self, mode=1, period=-1, freq=-1, callback=None, tick_hz=1000):
        if freq is not None and freq > 0:
            us = 1000000 / freq
        elif period is not None and period >= 0:
            us = period * 1000000 / tick_hz
        else:
            raise ValueError("indique period o freq")
        if us < 100:
            raise ValueError("periodo mínimo: 100 µs (las IRQ soft no son más rápidas)")
        self._period = us
        self._oneshot = mode == Timer.ONE_SHOT
        self._cb = callback
        self._next = _hal.micros() + us
        _sched.add_timer(self)

    def deinit(self):
        self._cb = None
        _sched.remove_timer(self)

    def value(self):
        if self._cb is None:
            return 0
        return max(0, int((self._next - _hal.micros()) / 1000))

    def __repr__(self):
        return "Timer(%d)" % self._id


class ADC:
    ATTN_0DB = 0
    ATTN_2_5DB = 1
    ATTN_6DB = 2
    ATTN_11DB = 3
    WIDTH_9BIT = 0
    WIDTH_10BIT = 1
    WIDTH_11BIT = 2
    WIDTH_12BIT = 3

    def __init__(self, pin, atten=None):
        self._id = _pin_id(pin)
        _check(_hal.adc_check(self._id))
        self._atten = ADC.ATTN_0DB if atten is None else atten
        self._bits = 12

    def atten(self, a):
        self._atten = a

    def width(self, w):
        self._bits = 9 + w

    def read(self):
        return _hal.adc_read(self._id, self._bits, self._atten)

    def read_u16(self):
        return _hal.adc_read(self._id, 16, self._atten)

    def read_uv(self):
        return _hal.adc_uv(self._id, self._atten)


class PWM:
    def __init__(self, dest, freq=None, duty=None, duty_u16=None, duty_ns=None):
        self._id = _pin_id(dest)
        self._freq = 5000 if freq is None else freq
        self._u16 = 32768
        if duty is not None:
            self._u16 = duty * 65535 // 1023
        if duty_u16 is not None:
            self._u16 = duty_u16
        if duty_ns is not None:
            self._u16 = int(duty_ns * self._freq * 65535 // 1000000000)
        self._apply()

    def _apply(self):
        u = max(0, min(65535, int(self._u16)))
        _check(_hal.pwm(self._id, self._freq, u / 65535))

    def init(self, freq=None, duty=None, duty_u16=None, duty_ns=None):
        if freq is not None:
            self._freq = freq
        if duty is not None:
            self._u16 = duty * 65535 // 1023
        if duty_u16 is not None:
            self._u16 = duty_u16
        self._apply()

    def freq(self, f=None):
        if f is None:
            return self._freq
        self._freq = f
        self._apply()

    def duty(self, d=None):
        if d is None:
            return self._u16 * 1023 // 65535
        self._u16 = d * 65535 // 1023
        self._apply()

    def duty_u16(self, d=None):
        if d is None:
            return self._u16
        self._u16 = d
        self._apply()

    def duty_ns(self, ns=None):
        if ns is None:
            return self._u16 * 1000000000 // (65535 * self._freq)
        self._u16 = int(ns * self._freq * 65535 // 1000000000)
        self._apply()

    def deinit(self):
        _hal.pwm_detach(self._id)


class UART:
    """UART del ESP32. UART(0) es la consola; UART(1) y UART(2) salen por sus pines TX/RX
    y se conectan por cable con otras placas (8N1)."""

    def __init__(self, id, baudrate=115200, bits=8, parity=None, stop=1, tx=None, rx=None, timeout=0, **kw):
        self._id = id
        self._timeout = timeout
        self.init(baudrate, bits, parity, stop, tx=tx, rx=rx, timeout=timeout)

    def init(self, baudrate=115200, bits=8, parity=None, stop=1, tx=None, rx=None, timeout=None, **kw):
        if bits != 8 or parity is not None or stop != 1:
            raise NotImplementedError("Solo se simula el formato 8N1")
        self.baudrate = baudrate
        if timeout is not None:
            self._timeout = timeout
        _check(_hal.uart_init(self._id, baudrate, -1 if tx is None else _pin_id(tx), -1 if rx is None else _pin_id(rx)))

    def write(self, buf):
        if isinstance(buf, str):
            buf = buf.encode()
        # En hexadecimal: un byte 0x00 cortaría la cadena al pasar a JavaScript.
        _check(_hal.uart_write(self._id, _hexlify(bytes(buf)).decode()))
        return len(buf)

    def any(self):
        return _hal.uart_available(self._id)

    def _wait(self):
        if self._timeout and not _hal.uart_available(self._id):
            t0 = _hal.micros()
            while not _hal.uart_available(self._id) and _hal.micros() - t0 < self._timeout * 1000:
                _hal.sleep_us(500)

    def read(self, n=-1):
        self._wait()
        out = bytearray()
        while (n < 0 or len(out) < n) and _hal.uart_available(self._id):
            out.append(_hal.uart_read(self._id))
        return bytes(out) if out else None

    def readinto(self, buf, n=-1):
        data = self.read(len(buf) if n < 0 else n)
        if not data:
            return None
        buf[: len(data)] = data
        return len(data)

    def readline(self):
        self._wait()
        out = bytearray()
        while _hal.uart_available(self._id):
            c = _hal.uart_read(self._id)
            out.append(c)
            if c == 10:
                break
        return bytes(out) if out else None

    def deinit(self):
        pass


def _pending(name, phase):
    class _P:
        def __init__(self, *a, **k):
            raise NotImplementedError(name + " todavía no está simulado (fase " + str(phase) + ")")
    return _P


def _hex(b):
    return _hexlify(bytes(b)).decode()


class I2C:
    """Bus I2C maestro. Por defecto (puerto ESP32 de MicroPython): I2C(0) SCL=18 SDA=19,
    I2C(1) SCL=25 SDA=26. Los dispositivos responden a nivel de registro si están
    alimentados y cableados a esos pines."""

    _DEF = {0: (18, 19), 1: (25, 26)}

    def __init__(self, id=0, scl=None, sda=None, freq=400000, timeout=50000):
        self._id = id
        dscl, dsda = I2C._DEF.get(id, (18, 19))
        self._scl = dscl if scl is None else _pin_id(scl)
        self._sda = dsda if sda is None else _pin_id(sda)
        _check(_hal.i2c_init(self._id, self._sda, self._scl, freq))

    def init(self, scl=None, sda=None, freq=400000, **kw):
        self.__init__(self._id, scl if scl is not None else self._scl, sda if sda is not None else self._sda, freq)

    def scan(self):
        s = _hal.i2c_scan(self._id)
        return [int(x) for x in s.split(",")] if s else []

    def writeto(self, addr, buf, stop=True):
        if not _hal.i2c_write(self._id, addr, _hex(buf)):
            raise OSError(19)  # ENODEV: nadie respondió (NACK)
        return len(buf)

    def writevto(self, addr, vector, stop=True):
        data = bytearray()
        for b in vector:
            data.extend(b)
        return self.writeto(addr, data, stop)

    def readfrom(self, addr, nbytes, stop=True):
        h = _hal.i2c_read(self._id, addr, nbytes)
        if h is None or h == "-":
            raise OSError(19)
        return _unhex(h)

    def readfrom_into(self, addr, buf, stop=True):
        data = self.readfrom(addr, len(buf), stop)
        buf[: len(data)] = data

    def readfrom_mem(self, addr, memaddr, nbytes, addrsize=8):
        self.writeto(addr, bytes([memaddr]) if addrsize == 8 else bytes([memaddr >> 8, memaddr & 0xFF]), False)
        return self.readfrom(addr, nbytes)

    def readfrom_mem_into(self, addr, memaddr, buf, addrsize=8):
        buf[:] = self.readfrom_mem(addr, memaddr, len(buf), addrsize)

    def writeto_mem(self, addr, memaddr, buf, addrsize=8):
        head = bytes([memaddr]) if addrsize == 8 else bytes([memaddr >> 8, memaddr & 0xFF])
        self.writeto(addr, head + bytes(buf))


class SoftI2C(I2C):
    """I2C por software: mismo comportamiento; usa los pines indicados."""

    def __init__(self, scl, sda, freq=400000, timeout=50000):
        I2C.__init__(self, 0, scl=scl, sda=sda, freq=freq)


def _unhex(h):
    return bytes(int(h[i : i + 2], 16) for i in range(0, len(h), 2))


def time_pulse_us(pin, pulse_level, timeout_us=1000000):
    """Duración del siguiente pulso en µs; -2 si no empieza a tiempo, -1 si no termina."""
    return _hal.pulse_in(_pin_id(pin), pulse_level, timeout_us)

SPI = _pending("SPI", 5)
SoftSPI = _pending("SoftSPI", 5)
RTC = _pending("RTC", 4)
WDT = _pending("WDT", 4)


def freq(f=None):
    return 240000000

def unique_id():
    return b"\x24\x0a\xc4\x00\x00\x01"

def reset():
    raise SystemExit("machine.reset()")

def soft_reset():
    raise SystemExit("machine.soft_reset()")

def idle():
    _hal.sleep_us(0)

def lightsleep(ms=None):
    _hal.sleep_us((ms or 0) * 1000)

def deepsleep(ms=None):
    raise NotImplementedError("deepsleep todavía no está simulado")
`;

export const SIM_TIME = String.raw`
import _hal
import _sim_sched as _sched

_MASK = 0x3FFFFFFF
_HALF = 0x20000000

def sleep(s):
    _sched.wait_us(s * 1000000)

def sleep_ms(ms):
    _sched.wait_us(ms * 1000)

def sleep_us(us):
    _sched.wait_us(us)

def ticks_us():
    _sched.service()
    return int(_hal.micros()) & _MASK

def ticks_ms():
    _sched.service()
    return int(_hal.micros() // 1000) & _MASK

def ticks_cpu():
    return ticks_us()

def ticks_add(t, d):
    return (t + d) & _MASK

def ticks_diff(a, b):
    return ((a - b + _HALF) & _MASK) - _HALF

def time():
    return int(_hal.epoch())

def time_ns():
    return int(_hal.epoch() * 1000000000)

def localtime(secs=None):
    return _hal.localtime(-1 if secs is None else secs)

gmtime = localtime
`;

/** Módulo `dht` (DHT11 / DHT22), como en el puerto ESP32 de MicroPython. */
export const SIM_DHT = String.raw`
import _hal


class _DHT:
    _kind = "dht22"

    def __init__(self, pin):
        self.pin = pin
        self._t = 0
        self._h = 0

    def measure(self):
        """Lee el sensor (~5 ms). OSError 110 (ETIMEDOUT) si no responde."""
        gpio = self.pin._id if hasattr(self.pin, "_id") else self.pin
        r = _hal.dht_read(gpio, self._kind)
        if r.startswith("ERR:"):
            print("[dht]", r[4:])
            raise OSError(110)
        t, h = r.split(",")
        self._t = float(t)
        self._h = float(h)


class DHT11(_DHT):
    _kind = "dht11"

    def temperature(self):
        return int(self._t)

    def humidity(self):
        return int(self._h)


class DHT22(_DHT):
    _kind = "dht22"

    def temperature(self):
        return self._t

    def humidity(self):
        return self._h
`;

/**
 * Controlador de pantallas OLED SSD1306 (misma API que el de micropython-lib, escrito para el
 * laboratorio). Envía la secuencia de inicialización y la GDDRAM por I2C.
 */
export const SIM_SSD1306 = String.raw`
import framebuf


class SSD1306(framebuf.FrameBuffer):
    def __init__(self, width, height, external_vcc):
        self.width = width
        self.height = height
        self.external_vcc = external_vcc
        self.pages = height // 8
        self.buffer = bytearray(self.pages * width)
        super().__init__(self.buffer, width, height, framebuf.MONO_VLSB)
        self.init_display()

    def init_display(self):
        for cmd in (
            0xAE,                     # pantalla apagada
            0x20, 0x00,               # direccionamiento horizontal
            0x40,                     # línea de inicio 0
            0xA1,                     # segmentos invertidos (columna 127 = SEG0)
            0xA8, self.height - 1,    # multiplexado
            0xC8,                     # barrido COM invertido
            0xD3, 0x00,               # desplazamiento vertical
            0xDA, 0x02 if self.width > 2 * self.height else 0x12,
            0xD5, 0x80,               # oscilador
            0xD9, 0x22 if self.external_vcc else 0xF1,
            0xDB, 0x30,               # VCOMH
            0x81, 0xFF,               # contraste
            0xA4,                     # mostrar la RAM
            0xA6,                     # sin inversión
            0x8D, 0x10 if self.external_vcc else 0x14,  # bomba de carga
            0xAF,                     # pantalla encendida
        ):
            self.write_cmd(cmd)
        self.fill(0)
        self.show()

    def poweroff(self):
        self.write_cmd(0xAE)

    def poweron(self):
        self.write_cmd(0xAF)

    def contrast(self, contrast):
        self.write_cmd(0x81)
        self.write_cmd(contrast)

    def invert(self, invert):
        self.write_cmd(0xA6 | (invert & 1))

    def rotate(self, rotate):
        self.write_cmd(0xC0 | ((rotate & 1) << 3))
        self.write_cmd(0xA0 | (rotate & 1))

    def show(self):
        x0 = 0
        x1 = self.width - 1
        if self.width != 128:
            off = (128 - self.width) // 2
            x0 += off
            x1 += off
        for cmd in (0x21, x0, x1, 0x22, 0, self.pages - 1):
            self.write_cmd(cmd)
        self.write_data(self.buffer)


class SSD1306_I2C(SSD1306):
    def __init__(self, width, height, i2c, addr=0x3C, external_vcc=False):
        self.i2c = i2c
        self.addr = addr
        self.temp = bytearray(2)
        self.write_list = [b"\x40", None]
        super().__init__(width, height, external_vcc)

    def write_cmd(self, cmd):
        self.temp[0] = 0x80  # Co = 1, D/C = 0
        self.temp[1] = cmd
        self.i2c.writeto(self.addr, self.temp)

    def write_data(self, buf):
        self.write_list[1] = buf
        self.i2c.writevto(self.addr, self.write_list)
`;

/**
 * Planificador de las IRQ "soft": temporizadores (machine.Timer) y flancos de pines (Pin.irq).
 * Las esperas se trocean hasta el siguiente vencimiento; los pines con IRQ se muestrean cada
 * 0,5 ms durante las esperas (las entradas solo cambian cuando cambia el circuito simulado).
 */
export const SIM_SCHED = String.raw`
import _hal

_timers = []
_irqs = []
_busy = False
_POLL_US = 500
_MAX_CATCHUP = 50


def add_timer(t):
    if t not in _timers:
        _timers.append(t)


def remove_timer(t):
    if t in _timers:
        _timers.remove(t)


def add_irq(p):
    if p not in _irqs:
        _irqs.append(p)


def remove_irq(p):
    if p in _irqs:
        _irqs.remove(p)


def service():
    """Ejecuta los callbacks pendientes (no reentrante, como las IRQ soft)."""
    global _busy
    if _busy or not (_timers or _irqs):
        return
    _busy = True
    try:
        for p in list(_irqs):
            v = _hal.digital_read(p._id)
            if v != p._irq_last:
                p._irq_last = v
                flag = 1 if v else 2
                if p._irq_trigger & flag:
                    p._irq_flags = flag
                    p._irq_handler(p)
        now = _hal.micros()
        for t in list(_timers):
            n = 0
            while t._cb is not None and now >= t._next and n < _MAX_CATCHUP:
                n += 1
                t._next += t._period
                cb = t._cb
                if t._oneshot:
                    t._cb = None
                    remove_timer(t)
                cb(t)
            if t._cb is not None and now >= t._next:
                t._next = now + t._period  # se perdieron vencimientos: como en el chip, no se acumulan
    finally:
        _busy = False


def wait_us(us):
    end = _hal.micros() + us
    if not (_timers or _irqs) or _busy:
        _hal.sleep_us(us)
        return
    while True:
        now = _hal.micros()
        if now >= end:
            break
        nxt = end
        for t in _timers:
            if t._next < nxt:
                nxt = t._next
        if _irqs and now + _POLL_US < nxt:
            nxt = now + _POLL_US
        if nxt > now:
            _hal.sleep_us(nxt - now)
        service()
        if not (_timers or _irqs):
            rest = end - _hal.micros()
            if rest > 0:
                _hal.sleep_us(rest)
            break
`;

/**
 * Módulo `network` (solo la estación, STA_IF). La asociación la decide el hilo principal según el
 * router del banco: SSID, contraseña y RSSI por la distancia. Códigos de estado del puerto ESP32.
 */
export const SIM_NETWORK = String.raw`
import _hal
import json
import time

STA_IF = 0
AP_IF = 1
STAT_IDLE = 1000
STAT_CONNECTING = 1001
STAT_GOT_IP = 1010
STAT_NO_AP_FOUND = 201
STAT_WRONG_PASSWORD = 202
STAT_BEACON_TIMEOUT = 200
AUTH_OPEN = 0
AUTH_WPA2_PSK = 3

_CODES = {
    "idle": STAT_IDLE,
    "connecting": STAT_CONNECTING,
    "connected": STAT_GOT_IP,
    "no-ap": STAT_NO_AP_FOUND,
    "wrong-password": STAT_WRONG_PASSWORD,
    "lost": STAT_BEACON_TIMEOUT,
}


class WLAN:
    def __init__(self, interface=STA_IF):
        if interface != STA_IF:
            raise NotImplementedError("modo punto de acceso (AP_IF) todavía no está simulado")
        self._active = False

    def active(self, is_active=None):
        if is_active is None:
            return self._active
        self._active = bool(is_active)
        if not self._active:
            _hal.wifi_disconnect()

    def connect(self, ssid=None, key=None, **kw):
        if not self._active:
            raise OSError("Wifi Not Started: llame antes a wlan.active(True)")
        _hal.wifi_connect(ssid, key or "")

    def disconnect(self):
        _hal.wifi_disconnect()

    def isconnected(self):
        return _hal.wifi_status() == "connected"

    def status(self, param=None):
        if param == "rssi":
            return int(json.loads(_hal.wifi_info())["rssi"])
        if param is not None:
            raise ValueError("parámetro de status no simulado: " + str(param))
        return _CODES.get(_hal.wifi_status(), STAT_IDLE)

    def ifconfig(self, *args):
        ip = json.loads(_hal.wifi_info())["ip"]
        return (ip, "255.255.255.0", "192.168.4.1", "192.168.4.1")

    def csi_enable(self, rate=50):
        """Extensión del laboratorio (el ESP32 real lo hace en C con esp_wifi_set_csi):
        hace ping al router a rate paquetes/s y captura el CSI de cada respuesta."""
        _hal.csi_enable(rate)

    def csi_read(self):
        """Espera al siguiente paquete del router. Devuelve (buf, rssi, t_ms) o None sin red.
        buf: 128 bytes con signo, pares (imag, real) de las subportadoras 0…31 y −32…−1."""
        r = _hal.csi_read()
        if not r:
            return None
        rssi, t, h = r.split(",")
        b = bytes.fromhex(h)
        return bytes(b), int(rssi), int(t)

    def scan(self):
        out = []
        for a in json.loads(_hal.wifi_scan()):
            out.append((a["ssid"].encode(), b"\x24\x0a\xc4\x00\x00\x01", a["channel"], int(a["rssi"]), AUTH_OPEN if a["open"] else AUTH_WPA2_PSK, False))
        return out

    def config(self, *args, **kw):
        if args and args[0] in ("mac",):
            return b"\x24\x0a\xc4\x00\x00\x02"
        if args and args[0] in ("essid", "ssid"):
            return json.loads(_hal.wifi_info())["ssid"]
        return None
`;

/**
 * `umqtt.simple` (micropython-lib) sobre el broker del laboratorio. Misma API y excepciones:
 * MQTTException con el código de CONNACK, OSError si no hay red o el host no existe.
 */
export const SIM_UMQTT = String.raw`
import _hal
import json
from binascii import hexlify, unhexlify


class MQTTException(Exception):
    pass


def _b(x):
    return x if isinstance(x, (bytes, bytearray)) else str(x).encode()


class MQTTClient:
    def __init__(self, client_id, server, port=0, user=None, password=None, keepalive=0, ssl=False, ssl_params={}):
        if ssl:
            raise NotImplementedError("MQTT sobre TLS todavía no está simulado")
        self.client_id = _b(client_id).decode()
        self.server = server
        self.port = port or 1883
        self.user = user
        self.pswd = password
        self.keepalive = keepalive
        self.cb = None
        self.lw = None
        self._h = 0

    def set_callback(self, f):
        self.cb = f

    def set_last_will(self, topic, msg, retain=False, qos=0):
        self.lw = {"topic": _b(topic).decode(), "payload": hexlify(_b(msg)).decode(), "qos": 1 if qos else 0, "retain": bool(retain)}

    def connect(self, clean_session=True, timeout=None):
        o = {"clientId": self.client_id, "host": str(self.server), "port": self.port, "clean": bool(clean_session)}
        if self.user is not None:
            o["user"] = _b(self.user).decode()
            o["password"] = _b(self.pswd or b"").decode()
        if self.lw:
            o["will"] = self.lw
        h, rc = [int(x) for x in _hal.mqtt_connect(json.dumps(o)).split(",")]
        self._h = h
        if rc == -1:
            raise OSError(118)  # sin Wi-Fi (EHOSTUNREACH en la pila de red)
        if rc == -2:
            raise OSError(-202)  # el host no resuelve / no hay ruta
        if rc == -3:
            raise OSError(110)  # ETIMEDOUT
        if rc != 0:
            raise MQTTException(rc)
        return False

    def disconnect(self):
        _hal.mqtt_disconnect(self._h)

    def ping(self):
        if not _hal.mqtt_connected(self._h):
            raise OSError(-1)

    def publish(self, topic, msg, retain=False, qos=0):
        if qos == 2:
            raise NotImplementedError("QoS 2 no está simulado")
        r = _hal.mqtt_pub(self._h, _b(topic).decode(), hexlify(_b(msg)).decode(), 1 if qos else 0, bool(retain))
        if r < 0:
            raise OSError(-1 if r == -4 else 110)

    def subscribe(self, topic, qos=0):
        if self.cb is None:
            raise AssertionError("Subscribe callback is not set")
        r = _hal.mqtt_sub(self._h, _b(topic).decode(), 1 if qos else 0)
        if r == 0x80:
            raise MQTTException(r)
        if r < 0:
            raise OSError(-1 if r == -4 else 110)

    def unsubscribe(self, topic):
        _hal.mqtt_unsub(self._h, _b(topic).decode())

    def _dispatch(self, raw):
        if not raw:
            return None
        m = json.loads(raw)
        if self.cb:
            self.cb(m["topic"].encode(), unhexlify(m["payload"]))
        return True

    def wait_msg(self):
        raw = _hal.mqtt_check(self._h, True)
        if not raw:
            raise OSError(-1)  # conexión cerrada
        return self._dispatch(raw)

    def check_msg(self):
        if not _hal.mqtt_connected(self._h):
            raw = _hal.mqtt_check(self._h, False)
            if not raw:
                raise OSError(-1)
            return self._dispatch(raw)
        return self._dispatch(_hal.mqtt_check(self._h, False))
`;

/** Se ejecuta antes del programa: instala los módulos simulados en sys.modules. */
export const SIM_BOOT = String.raw`
import sys
import _sim_machine
import _sim_time
import _sim_dht
import _sim_ssd1306
import _sim_network
import _sim_umqtt
sys.modules["network"] = _sim_network
sys.modules["umqtt"] = _sim_umqtt
sys.modules["umqtt.simple"] = _sim_umqtt
sys.modules["umqtt.robust"] = _sim_umqtt
sys.modules["machine"] = _sim_machine
sys.modules["time"] = _sim_time
sys.modules["utime"] = _sim_time
sys.modules["dht"] = _sim_dht
sys.modules["ssd1306"] = _sim_ssd1306
del _sim_machine, _sim_time, _sim_dht, _sim_ssd1306, _sim_network, _sim_umqtt
`;
