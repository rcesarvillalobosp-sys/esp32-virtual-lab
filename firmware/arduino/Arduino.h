// ESP32 Virtual Lab — API Arduino-ESP32 simulada a nivel de HAL.
//
// El sketch se compila de verdad con Clang a WebAssembly. Estas funciones no inventan
// resultados: delegan en el simulador del laboratorio (importaciones del módulo "hal"),
// que acopla cada GPIO al circuito y al motor eléctrico.
//
// Cubre: pinMode, digitalWrite/Read, analogRead (+MilliVolts), analogWrite, LEDC (API de
// arduino-esp32 2.x y 3.x), delay, millis, micros, Serial, String básico, random y utilidades.
#pragma once

#include <math.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define HAL_IMPORT(name) __attribute__((import_module("hal"), import_name(name)))

extern "C" {
HAL_IMPORT("pin_mode") void hal_pin_mode(int pin, int mode);
HAL_IMPORT("digital_write") void hal_digital_write(int pin, int level);
HAL_IMPORT("digital_read") int hal_digital_read(int pin);
HAL_IMPORT("analog_read") int hal_analog_read(int pin, int bits);
HAL_IMPORT("analog_mv") int hal_analog_mv(int pin);
HAL_IMPORT("pwm") int hal_pwm(int pin, double freq, int bits, uint32_t duty);
HAL_IMPORT("pwm_detach") void hal_pwm_detach(int pin);
HAL_IMPORT("delay_us") void hal_delay_us(double us);
HAL_IMPORT("micros") double hal_micros(void);
HAL_IMPORT("uart_begin") int hal_uart_begin(int port, uint32_t baud, int rx, int tx);
HAL_IMPORT("uart_write") void hal_uart_write(int port, const uint8_t* data, int len);
HAL_IMPORT("uart_available") int hal_uart_available(int port);
HAL_IMPORT("uart_read") int hal_uart_read(int port);
HAL_IMPORT("i2c_init") int hal_i2c_init(int bus, int sda, int scl, uint32_t freq);
HAL_IMPORT("i2c_write") int hal_i2c_write(int bus, int addr, const uint8_t* data, int len);
HAL_IMPORT("i2c_read") int hal_i2c_read(int bus, int addr, uint8_t* out, int n);
HAL_IMPORT("dht_read") int hal_dht_read(int gpio, int kind, float* t, float* h);
HAL_IMPORT("pulse_in") double hal_pulse_in(int gpio, int level, double timeout_us);
}

typedef uint8_t byte;
typedef bool boolean;
typedef unsigned int word;

#define HIGH 0x1
#define LOW 0x0
#define INPUT 0x01
#define OUTPUT 0x03
#define PULLUP 0x04
#define INPUT_PULLUP 0x05
#define PULLDOWN 0x08
#define INPUT_PULLDOWN 0x09
#define OPEN_DRAIN 0x10
#define OUTPUT_OPEN_DRAIN 0x13

#define LED_BUILTIN 2
#define BUILTIN_LED 2
#define A0 36
#define A3 39
#define A4 32
#define A5 33
#define A6 34
#define A7 35
#define DAC1 25
#define DAC2 26

#define DEC 10
#define HEX 16
#define OCT 8
#define BIN 2

#define PI 3.1415926535897932384626433832795
#define HALF_PI 1.5707963267948966192313216916398
#define TWO_PI 6.283185307179586476925286766559
#define DEG_TO_RAD 0.017453292519943295769236907684886
#define RAD_TO_DEG 57.295779513082320876798154814105

#define constrain(amt, low, high) ((amt) < (low) ? (low) : ((amt) > (high) ? (high) : (amt)))
#define radians(deg) ((deg) * DEG_TO_RAD)
#define degrees(rad) ((rad) * RAD_TO_DEG)
#define sq(x) ((x) * (x))
#define bitRead(value, bit) (((value) >> (bit)) & 0x01)
#define bitSet(value, bit) ((value) |= (1UL << (bit)))
#define bitClear(value, bit) ((value) &= ~(1UL << (bit)))
#define bitWrite(value, bit, bitvalue) ((bitvalue) ? bitSet(value, bit) : bitClear(value, bit))
#define bit(b) (1UL << (b))
#define lowByte(w) ((uint8_t)((w) & 0xff))
#define highByte(w) ((uint8_t)((w) >> 8))

template <typename T, typename U> inline auto min(T a, U b) -> decltype(a < b ? a : b) { return a < b ? a : b; }
template <typename T, typename U> inline auto max(T a, U b) -> decltype(a > b ? a : b) { return a > b ? a : b; }

inline void pinMode(uint8_t pin, uint8_t mode) { hal_pin_mode(pin, mode); }
inline void digitalWrite(uint8_t pin, uint8_t val) { hal_digital_write(pin, val ? 1 : 0); }
inline int digitalRead(uint8_t pin) { return hal_digital_read(pin); }

void analogReadResolution(uint8_t bits);
int analogRead(uint8_t pin);
inline uint32_t analogReadMilliVolts(uint8_t pin) { return (uint32_t)hal_analog_mv(pin); }
void analogWriteResolution(uint8_t bits);
void analogWriteFrequency(uint32_t freq);
void analogWrite(uint8_t pin, int value);

// LEDC, API de arduino-esp32 3.x (por pin)
bool ledcAttach(uint8_t pin, uint32_t freq, uint8_t resolution);
bool ledcWrite(uint8_t pinOrChannel, uint32_t duty);
bool ledcDetach(uint8_t pin);
uint32_t ledcReadFreq(uint8_t pin);
// LEDC, API de arduino-esp32 2.x (por canal)
uint32_t ledcSetup(uint8_t channel, uint32_t freq, uint8_t resolution);
void ledcAttachPin(uint8_t pin, uint8_t channel);
void ledcDetachPin(uint8_t pin);

/* ───────────── Tiempo e interrupciones ─────────────
 * Las interrupciones de pin y de temporizador se atienden en cada espera (delay,
 * delayMicroseconds, yield) y al leer millis()/micros(): las esperas se trocean hasta el
 * siguiente vencimiento y las entradas con interrupción se muestrean cada 0,5 ms. */
void __lab_service();
void __lab_wait_us(double us);
inline void delay(uint32_t ms) { __lab_wait_us((double)ms * 1000.0); }
inline void delayMicroseconds(uint32_t us) { __lab_wait_us((double)us); }
inline unsigned long micros() { __lab_service(); return (unsigned long)hal_micros(); }
inline unsigned long millis() { __lab_service(); return (unsigned long)(hal_micros() / 1000.0); }
inline void yield() { __lab_wait_us(0); }

#define IRAM_ATTR
#define ARDUINO_ISR_ATTR
#define RISING 0x01
#define FALLING 0x02
#define CHANGE 0x03
#define digitalPinToInterrupt(p) (p)
void attachInterrupt(uint8_t pin, void (*isr)(void), int mode);
void attachInterruptArg(uint8_t pin, void (*isr)(void*), void* arg, int mode);
void detachInterrupt(uint8_t pin);
void noInterrupts();
void interrupts();

typedef struct { int dummy; } portMUX_TYPE;
#define portMUX_INITIALIZER_UNLOCKED {0}
#define portENTER_CRITICAL(m) noInterrupts()
#define portEXIT_CRITICAL(m) interrupts()
#define portENTER_CRITICAL_ISR(m) noInterrupts()
#define portEXIT_CRITICAL_ISR(m) interrupts()

// Temporizadores hardware, API de arduino-esp32 3.x
typedef struct hw_timer_s hw_timer_t;
hw_timer_t* timerBegin(uint32_t frequency);
void timerEnd(hw_timer_t* timer);
void timerStart(hw_timer_t* timer);
void timerStop(hw_timer_t* timer);
void timerRestart(hw_timer_t* timer);
void timerWrite(hw_timer_t* timer, uint64_t value);
uint64_t timerRead(hw_timer_t* timer);
uint64_t timerReadMicros(hw_timer_t* timer);
uint64_t timerReadMillis(hw_timer_t* timer);
double timerReadSeconds(hw_timer_t* timer);
void timerAttachInterrupt(hw_timer_t* timer, void (*isr)(void));
void timerAttachInterruptArg(hw_timer_t* timer, void (*isr)(void*), void* arg);
void timerDetachInterrupt(hw_timer_t* timer);
void timerAlarm(hw_timer_t* timer, uint64_t alarm_value, bool autoreload, uint64_t reload_count);

long map(long x, long in_min, long in_max, long out_min, long out_max);
long random(long max);
long random(long min, long max);
void randomSeed(unsigned long seed);

/* ───────────── String (subconjunto) ───────────── */
class String {
 public:
  String(const char* s = "");
  String(const String& o);
  String(char c);
  String(int v, unsigned char base = 10);
  String(unsigned int v, unsigned char base = 10);
  String(long v, unsigned char base = 10);
  String(unsigned long v, unsigned char base = 10);
  String(float v, unsigned char decimals = 2);
  String(double v, unsigned char decimals = 2);
  ~String();
  String& operator=(const String& o);
  String& operator=(const char* s);
  String& operator+=(const String& o);
  String& operator+=(const char* s);
  String& operator+=(char c);
  String& operator+=(int v);
  String& operator+=(long v);
  String& operator+=(unsigned long v);
  String& operator+=(double v);
  bool operator==(const String& o) const;
  bool operator==(const char* s) const;
  bool operator!=(const String& o) const { return !(*this == o); }
  char operator[](unsigned int i) const;
  unsigned int length() const { return len_; }
  const char* c_str() const { return buf_; }
  int toInt() const;
  float toFloat() const;
  int indexOf(char c, unsigned int from = 0) const;
  int indexOf(const String& s, unsigned int from = 0) const;
  String substring(unsigned int from) const;
  String substring(unsigned int from, unsigned int to) const;
  void trim();
  void toUpperCase();
  void toLowerCase();
  bool startsWith(const String& s) const;
  bool endsWith(const String& s) const;
  void concat(const String& o) { *this += o; }

 private:
  void assign(const char* s, unsigned int n);
  char* buf_ = nullptr;
  unsigned int len_ = 0;
};
String operator+(const String& a, const String& b);
String operator+(const String& a, const char* b);
String operator+(const char* a, const String& b);

/* ───────────── Serial ───────────── */
class Print {
 public:
  virtual ~Print() {}
  virtual size_t write(uint8_t c) = 0;
  virtual size_t write(const uint8_t* buf, size_t n);
  size_t write(const char* s) { return write((const uint8_t*)s, strlen(s)); }
  size_t print(const char* s) { return write(s); }
  size_t print(const String& s) { return write(s.c_str()); }
  size_t print(char c) { return write((uint8_t)c); }
  size_t print(int n, int base = DEC) { return printNumber((long)n, base); }
  size_t print(unsigned int n, int base = DEC) { return printUnsigned((unsigned long)n, base); }
  size_t print(long n, int base = DEC) { return printNumber(n, base); }
  size_t print(unsigned long n, int base = DEC) { return printUnsigned(n, base); }
  size_t print(unsigned char n, int base = DEC) { return printUnsigned((unsigned long)n, base); }
  size_t print(double n, int digits = 2);
  size_t print(bool b) { return print(b ? 1 : 0); }
  template <typename T> size_t println(T v) { size_t n = print(v); return n + println(); }
  template <typename T> size_t println(T v, int fmt) { size_t n = print(v, fmt); return n + println(); }
  size_t println() { return write("\r\n"); }
  size_t printf(const char* fmt, ...) __attribute__((format(printf, 2, 3)));

 private:
  size_t printNumber(long n, int base);
  size_t printUnsigned(unsigned long n, int base);
};

/** UART del ESP32: Serial (UART0, consola), Serial1 y Serial2 (por cable, 8N1). */
class HardwareSerial : public Print {
 public:
  explicit HardwareSerial(int port) : port_(port) {}
  /** begin(baudios, config, rx, tx): rx/tx = -1 usa los pines por defecto (UART2: RX 16, TX 17). */
  void begin(unsigned long baud, uint32_t config = 0, int8_t rx = -1, int8_t tx = -1) {
    (void)config;
    hal_uart_begin(port_, (uint32_t)baud, rx, tx);
  }
  void end() {}
  int available() { return hal_uart_available(port_) + (peeked_ >= 0 ? 1 : 0); }
  int read() {
    if (peeked_ >= 0) { int c = peeked_; peeked_ = -1; return c; }
    return hal_uart_read(port_);
  }
  int peek() {
    if (peeked_ < 0) peeked_ = hal_uart_read(port_);
    return peeked_;
  }
  void flush() {}
  String readString();
  String readStringUntil(char terminator);
  size_t write(uint8_t c) override { hal_uart_write(port_, &c, 1); return 1; }
  size_t write(const uint8_t* buf, size_t n) override { hal_uart_write(port_, buf, (int)n); return n; }
  using Print::write;
  operator bool() const { return true; }

 private:
  int port_;
  int peeked_ = -1;
};

extern HardwareSerial Serial;
extern HardwareSerial Serial1;
extern HardwareSerial Serial2;

/** Duración del siguiente pulso a state en µs; 0 si vence 	imeout (como en Arduino). */
unsigned long pulseIn(uint8_t pin, uint8_t state, unsigned long timeout = 1000000UL);

/* ───────────── Wire (I2C maestro). Por defecto SDA = 21, SCL = 22 ───────────── */
class TwoWire {
 public:
  explicit TwoWire(int bus) : bus_(bus) {}
  bool begin(int sda = -1, int scl = -1, uint32_t frequency = 100000);
  void setClock(uint32_t frequency) { (void)frequency; }
  void beginTransmission(uint8_t address);
  size_t write(uint8_t b);
  size_t write(const uint8_t* data, size_t n);
  /** 0 = correcto, 2 = NACK en la dirección (nadie responde). */
  uint8_t endTransmission(bool sendStop = true);
  uint8_t requestFrom(uint8_t address, uint8_t quantity, bool sendStop = true);
  int available() { return rxLen_ - rxPos_; }
  int read() { return rxPos_ < rxLen_ ? rxBuf_[rxPos_++] : -1; }
  int peek() { return rxPos_ < rxLen_ ? rxBuf_[rxPos_] : -1; }

 private:
  int bus_;
  uint8_t addr_ = 0;
  uint8_t txBuf_[128];
  int txLen_ = 0;
  uint8_t rxBuf_[128];
  int rxLen_ = 0;
  int rxPos_ = 0;
};
extern TwoWire Wire;
extern TwoWire Wire1;

/* ───────────── DHT (API de la biblioteca de Adafruit) ───────────── */
#define DHT11 11
#define DHT22 22
class DHT {
 public:
  DHT(uint8_t pin, uint8_t type) : pin_(pin), type_(type) {}
  void begin() {}
  /** Temperatura en °C (o °F); NAN si el sensor no responde. */
  float readTemperature(bool fahrenheit = false);
  /** Humedad relativa en %; NAN si el sensor no responde. */
  float readHumidity();

 private:
  bool read();
  uint8_t pin_, type_;
  float t_ = NAN, h_ = NAN;
  unsigned long last_ = 0;
  bool ok_ = false;
};

/* ───────────── Servo (API de ESP32Servo): 50 Hz, pulso de 0,5 a 2,4 ms ───────────── */
class Servo {
 public:
  int attach(int pin, int minUs = 544, int maxUs = 2400);
  void detach();
  void write(int angle);
  void writeMicroseconds(int us);
  int read() const { return angle_; }
  bool attached() const { return pin_ >= 0; }

 private:
  int pin_ = -1, min_ = 544, max_ = 2400, angle_ = 90;
};

void setup();
void loop();
