// Implementación de la API Arduino-ESP32 simulada. Ver Arduino.h.
#include "Arduino.h"

HardwareSerial Serial(0);
HardwareSerial Serial1(1);
HardwareSerial Serial2(2);

/* ───────────── ADC y PWM ───────────── */

static uint8_t g_adcBits = 12;
static uint8_t g_pwmBits = 8;
static uint32_t g_pwmFreq = 1000;

void analogReadResolution(uint8_t bits) { g_adcBits = bits < 9 ? 9 : (bits > 12 ? 12 : bits); }
int analogRead(uint8_t pin) { return hal_analog_read(pin, g_adcBits); }
void analogWriteResolution(uint8_t bits) { g_pwmBits = bits ? bits : 8; }
void analogWriteFrequency(uint32_t freq) { g_pwmFreq = freq ? freq : 1000; }
void analogWrite(uint8_t pin, int value) {
  if (value < 0) value = 0;
  hal_pwm(pin, (double)g_pwmFreq, g_pwmBits, (uint32_t)value);
}

// API 3.x: un canal LEDC por pin.
static struct { uint32_t freq; uint8_t bits; bool used; } g_pinPwm[40];

bool ledcAttach(uint8_t pin, uint32_t freq, uint8_t resolution) {
  if (pin >= 40) return false;
  g_pinPwm[pin] = {freq, resolution, true};
  return hal_pwm(pin, (double)freq, resolution, 0) != 0;
}

// API 2.x: 16 canales; cada canal puede tener varios pines.
static struct { uint32_t freq; uint8_t bits; uint32_t duty; } g_ch[16];
static int8_t g_pinChannel[40] = {-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1,
                                  -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1};
static bool g_legacyLedc = false;

uint32_t ledcSetup(uint8_t channel, uint32_t freq, uint8_t resolution) {
  if (channel >= 16) return 0;
  g_legacyLedc = true;
  g_ch[channel].freq = freq;
  g_ch[channel].bits = resolution;
  return freq;
}

void ledcAttachPin(uint8_t pin, uint8_t channel) {
  if (pin >= 40 || channel >= 16) return;
  g_pinChannel[pin] = (int8_t)channel;
  hal_pwm(pin, (double)g_ch[channel].freq, g_ch[channel].bits, g_ch[channel].duty);
}

void ledcDetachPin(uint8_t pin) {
  if (pin < 40) g_pinChannel[pin] = -1;
  hal_pwm_detach(pin);
}

bool ledcWrite(uint8_t pinOrChannel, uint32_t duty) {
  if (g_legacyLedc && pinOrChannel < 16) {
    g_ch[pinOrChannel].duty = duty;
    for (int p = 0; p < 40; p++)
      if (g_pinChannel[p] == pinOrChannel) hal_pwm(p, (double)g_ch[pinOrChannel].freq, g_ch[pinOrChannel].bits, duty);
    return true;
  }
  uint8_t pin = pinOrChannel;
  if (pin >= 40 || !g_pinPwm[pin].used) return false;
  return hal_pwm(pin, (double)g_pinPwm[pin].freq, g_pinPwm[pin].bits, duty) != 0;
}

bool ledcDetach(uint8_t pin) {
  if (pin < 40) g_pinPwm[pin].used = false;
  hal_pwm_detach(pin);
  return true;
}

uint32_t ledcReadFreq(uint8_t pin) { return pin < 40 ? g_pinPwm[pin].freq : 0; }

/* ───────────── Utilidades ───────────── */

long map(long x, long in_min, long in_max, long out_min, long out_max) {
  if (in_max == in_min) return out_min;
  return (x - in_min) * (out_max - out_min) / (in_max - in_min) + out_min;
}

long random(long howbig) { return howbig <= 0 ? 0 : rand() % howbig; }
long random(long howsmall, long howbig) { return howsmall >= howbig ? howsmall : howsmall + random(howbig - howsmall); }
void randomSeed(unsigned long seed) { if (seed) srand((unsigned)seed); }

/* ───────────── Print ───────────── */

size_t Print::write(const uint8_t* buf, size_t n) {
  size_t k = 0;
  while (n--) k += write(*buf++);
  return k;
}

size_t Print::printUnsigned(unsigned long n, int base) {
  if (base < 2) base = 10;
  char buf[8 * sizeof(long) + 1];
  char* p = &buf[sizeof(buf) - 1];
  *p = '\0';
  do {
    unsigned long m = n;
    n /= base;
    char c = (char)(m - base * n);
    *--p = c < 10 ? c + '0' : c + 'A' - 10;
  } while (n);
  return write(p);
}

size_t Print::printNumber(long n, int base) {
  if (base == 10 && n < 0) return print('-') + printUnsigned((unsigned long)(-n), 10);
  return printUnsigned((unsigned long)n, base);
}

size_t Print::print(double n, int digits) {
  char buf[48];
  if (isnan(n)) return write("nan");
  if (isinf(n)) return write(n > 0 ? "inf" : "-inf");
  snprintf(buf, sizeof(buf), "%.*f", digits, n);
  return write(buf);
}

size_t Print::printf(const char* fmt, ...) {
  char buf[256];
  va_list ap;
  va_start(ap, fmt);
  int n = vsnprintf(buf, sizeof(buf), fmt, ap);
  va_end(ap);
  if (n < 0) return 0;
  return write((const uint8_t*)buf, (size_t)(n < (int)sizeof(buf) ? n : (int)sizeof(buf) - 1));
}

String HardwareSerial::readString() {
  String s;
  unsigned long start = millis();
  while (millis() - start < 1000) {
    if (available()) {
      s += (char)read();
      start = millis();
    } else {
      delay(1);
    }
  }
  return s;
}

String HardwareSerial::readStringUntil(char terminator) {
  String s;
  unsigned long start = millis();
  while (millis() - start < 1000) {
    if (available()) {
      char c = (char)read();
      if (c == terminator) break;
      s += c;
      start = millis();
    } else {
      delay(1);
    }
  }
  return s;
}

/* ───────────── String ───────────── */

void String::assign(const char* s, unsigned int n) {
  char* nb = (char*)malloc(n + 1);
  if (n) memcpy(nb, s, n);
  nb[n] = '\0';
  free(buf_);
  buf_ = nb;
  len_ = n;
}

String::String(const char* s) { assign(s ? s : "", s ? (unsigned)strlen(s) : 0); }
String::String(const String& o) { assign(o.buf_, o.len_); }
String::String(char c) { assign(&c, 1); }
static String fromInteger(long v, unsigned char base, bool isSigned) {
  char buf[40];
  if (base == 10) snprintf(buf, sizeof(buf), isSigned ? "%ld" : "%lu", v);
  else if (base == 16) snprintf(buf, sizeof(buf), "%lx", v);
  else {
    unsigned long u = (unsigned long)v;
    char* p = &buf[39];
    *p = 0;
    do { *--p = "0123456789abcdef"[u % base]; u /= base; } while (u);
    return String(p);
  }
  return String(buf);
}
String::String(int v, unsigned char base) : String(fromInteger(v, base, true)) {}
String::String(unsigned int v, unsigned char base) : String(fromInteger((long)v, base, false)) {}
String::String(long v, unsigned char base) : String(fromInteger(v, base, true)) {}
String::String(unsigned long v, unsigned char base) : String(fromInteger((long)v, base, false)) {}
String::String(float v, unsigned char d) : String((double)v, d) {}
String::String(double v, unsigned char d) {
  char buf[48];
  snprintf(buf, sizeof(buf), "%.*f", d, v);
  assign(buf, (unsigned)strlen(buf));
}
String::~String() { free(buf_); }
String& String::operator=(const String& o) { if (this != &o) assign(o.buf_, o.len_); return *this; }
String& String::operator=(const char* s) { assign(s ? s : "", s ? (unsigned)strlen(s) : 0); return *this; }
String& String::operator+=(const String& o) {
  unsigned int n = len_ + o.len_;
  char* nb = (char*)malloc(n + 1);
  memcpy(nb, buf_, len_);
  memcpy(nb + len_, o.buf_, o.len_);
  nb[n] = '\0';
  free(buf_);
  buf_ = nb;
  len_ = n;
  return *this;
}
String& String::operator+=(const char* s) { return *this += String(s); }
String& String::operator+=(char c) { return *this += String(c); }
String& String::operator+=(int v) { return *this += String(v); }
String& String::operator+=(long v) { return *this += String(v); }
String& String::operator+=(unsigned long v) { return *this += String(v); }
String& String::operator+=(double v) { return *this += String(v); }
bool String::operator==(const String& o) const { return len_ == o.len_ && memcmp(buf_, o.buf_, len_) == 0; }
bool String::operator==(const char* s) const { return strcmp(buf_, s ? s : "") == 0; }
char String::operator[](unsigned int i) const { return i < len_ ? buf_[i] : '\0'; }
int String::toInt() const { return atoi(buf_); }
float String::toFloat() const { return (float)atof(buf_); }
int String::indexOf(char c, unsigned int from) const {
  for (unsigned int i = from; i < len_; i++) if (buf_[i] == c) return (int)i;
  return -1;
}
int String::indexOf(const String& s, unsigned int from) const {
  if (from >= len_) return -1;
  const char* p = strstr(buf_ + from, s.buf_);
  return p ? (int)(p - buf_) : -1;
}
String String::substring(unsigned int from) const { return substring(from, len_); }
String String::substring(unsigned int from, unsigned int to) const {
  if (from > to) { unsigned int t = from; from = to; to = t; }
  if (from > len_) from = len_;
  if (to > len_) to = len_;
  String r;
  r.assign(buf_ + from, to - from);
  return r;
}
void String::trim() {
  unsigned int b = 0, e = len_;
  while (b < e && (buf_[b] == ' ' || buf_[b] == '\t' || buf_[b] == '\r' || buf_[b] == '\n')) b++;
  while (e > b && (buf_[e - 1] == ' ' || buf_[e - 1] == '\t' || buf_[e - 1] == '\r' || buf_[e - 1] == '\n')) e--;
  String r = substring(b, e);
  *this = r;
}
void String::toUpperCase() { for (unsigned int i = 0; i < len_; i++) if (buf_[i] >= 'a' && buf_[i] <= 'z') buf_[i] -= 32; }
void String::toLowerCase() { for (unsigned int i = 0; i < len_; i++) if (buf_[i] >= 'A' && buf_[i] <= 'Z') buf_[i] += 32; }
bool String::startsWith(const String& s) const { return s.len_ <= len_ && memcmp(buf_, s.buf_, s.len_) == 0; }
bool String::endsWith(const String& s) const { return s.len_ <= len_ && memcmp(buf_ + len_ - s.len_, s.buf_, s.len_) == 0; }
String operator+(const String& a, const String& b) { String r(a); r += b; return r; }
String operator+(const String& a, const char* b) { String r(a); r += b; return r; }
String operator+(const char* a, const String& b) { String r(a); r += b; return r; }

/* ───────────── pulseIn, Wire, DHT, Servo ───────────── */

unsigned long pulseIn(uint8_t pin, uint8_t state, unsigned long timeout) {
  double us = hal_pulse_in(pin, state, (double)timeout);
  return us < 0 ? 0 : (unsigned long)us;
}

TwoWire Wire(0);
TwoWire Wire1(1);

bool TwoWire::begin(int sda, int scl, uint32_t frequency) {
  if (sda < 0) sda = bus_ == 0 ? 21 : 33;
  if (scl < 0) scl = bus_ == 0 ? 22 : 32;
  return hal_i2c_init(bus_, sda, scl, frequency) != 0;
}
void TwoWire::beginTransmission(uint8_t address) { addr_ = address; txLen_ = 0; }
size_t TwoWire::write(uint8_t b) {
  if (txLen_ >= (int)sizeof(txBuf_)) return 0;
  txBuf_[txLen_++] = b;
  return 1;
}
size_t TwoWire::write(const uint8_t* data, size_t n) {
  size_t k = 0;
  while (k < n && write(data[k])) k++;
  return k;
}
uint8_t TwoWire::endTransmission(bool sendStop) {
  (void)sendStop;
  int ack = hal_i2c_write(bus_, addr_, txBuf_, txLen_);
  txLen_ = 0;
  return ack ? 0 : 2;
}
uint8_t TwoWire::requestFrom(uint8_t address, uint8_t quantity, bool sendStop) {
  (void)sendStop;
  if (quantity > sizeof(rxBuf_)) quantity = sizeof(rxBuf_);
  rxPos_ = 0;
  rxLen_ = hal_i2c_read(bus_, address, rxBuf_, quantity);
  return (uint8_t)rxLen_;
}

bool DHT::read() {
  // Como la biblioteca real: no se lee más de una vez cada 2 s.
  if (ok_ && millis() - last_ < 2000) return true;
  last_ = millis();
  float t, h;
  ok_ = hal_dht_read(pin_, type_, &t, &h) != 0;
  if (ok_) { t_ = t; h_ = h; } else { t_ = NAN; h_ = NAN; }
  return ok_;
}
float DHT::readTemperature(bool fahrenheit) {
  if (!read()) return NAN;
  return fahrenheit ? t_ * 1.8f + 32.0f : t_;
}
float DHT::readHumidity() { return read() ? h_ : NAN; }

int Servo::attach(int pin, int minUs, int maxUs) {
  pin_ = pin;
  min_ = minUs;
  max_ = maxUs;
  if (!hal_pwm(pin, 50.0, 16, 0)) { pin_ = -1; return 0; }
  write(angle_);
  return 1;
}
void Servo::detach() { if (pin_ >= 0) hal_pwm_detach(pin_); pin_ = -1; }
void Servo::writeMicroseconds(int us) {
  if (pin_ < 0) return;
  if (us < min_) us = min_;
  if (us > max_) us = max_;
  hal_pwm(pin_, 50.0, 16, (uint32_t)((double)us / 20000.0 * 65536.0));
}
void Servo::write(int angle) {
  if (angle < 0) angle = 0;
  if (angle > 180) angle = 180;
  angle_ = angle;
  writeMicroseconds(min_ + (max_ - min_) * angle / 180);
}

/* ───────────── Punto de entrada para el simulador ───────────── */

extern "C" __attribute__((export_name("sketch_setup"))) void sketch_setup() { setup(); }
extern "C" __attribute__((export_name("sketch_loop"))) void sketch_loop() { loop(); }

/* ───────────── Interrupciones y temporizadores ───────────── */

namespace {
struct PinIsr {
  uint8_t pin;
  int mode;
  int last;
  void (*fn)(void);
  void (*fnArg)(void*);
  void* arg;
};
const int MAX_ISR = 16;
PinIsr pinIsrs[MAX_ISR];
int pinIsrCount = 0;
bool inService = false;
int masked = 0;
const double POLL_US = 500.0;
}  // namespace

struct hw_timer_s {
  bool used;
  uint32_t freq;      // Hz del contador
  bool running;
  double startUs;     // instante en que el contador valía 0
  double pausedTicks;
  bool alarmOn;
  bool autoreload;
  uint64_t alarm;     // en cuentas
  uint64_t reloadCount;
  uint64_t fired;
  double nextUs;
  void (*fn)(void);
  void (*fnArg)(void*);
  void* arg;
};

static hw_timer_s timers[4];

static double timerPeriodUs(const hw_timer_s* t) { return (double)t->alarm * 1e6 / (double)t->freq; }

static void armTimer(hw_timer_s* t) {
  if (!t->alarmOn || !t->running || t->alarm == 0) return;
  double ticks = (hal_micros() - t->startUs) * t->freq / 1e6;
  double remaining = (double)t->alarm - ticks;
  t->nextUs = hal_micros() + (remaining > 0 ? remaining : 0) * 1e6 / t->freq;
}

static bool anyActive() {
  if (pinIsrCount) return true;
  for (auto& t : timers)
    if (t.used && t.running && t.alarmOn && (t.fn || t.fnArg)) return true;
  return false;
}

void __lab_service() {
  if (inService || masked || !anyActive()) return;
  inService = true;
  for (int k = 0; k < pinIsrCount; k++) {
    PinIsr& s = pinIsrs[k];
    int v = hal_digital_read(s.pin);
    if (v == s.last) continue;
    s.last = v;
    bool fire = (v && (s.mode & RISING)) || (!v && (s.mode & FALLING));
    if (!fire) continue;
    if (s.fn) s.fn();
    if (s.fnArg) s.fnArg(s.arg);
  }
  double now = hal_micros();
  for (auto& t : timers) {
    if (!t.used || !t.running || !t.alarmOn || !(t.fn || t.fnArg)) continue;
    int n = 0;
    while (t.alarmOn && now >= t.nextUs && n < 50) {
      n++;
      t.fired++;
      if (t.autoreload) {
        t.nextUs += timerPeriodUs(&t);
        t.startUs = t.nextUs - timerPeriodUs(&t);
      } else {
        t.alarmOn = false;
      }
      if (t.reloadCount && t.fired >= t.reloadCount) t.alarmOn = false;
      if (t.fn) t.fn();
      if (t.fnArg) t.fnArg(t.arg);
    }
    if (t.alarmOn && now >= t.nextUs) t.nextUs = now + timerPeriodUs(&t);
  }
  inService = false;
}

void __lab_wait_us(double us) {
  double end = hal_micros() + us;
  if (inService || !anyActive()) {
    hal_delay_us(us);
    return;
  }
  for (;;) {
    double now = hal_micros();
    if (now >= end) break;
    double next = end;
    for (auto& t : timers)
      if (t.used && t.running && t.alarmOn && (t.fn || t.fnArg) && t.nextUs < next) next = t.nextUs;
    if (pinIsrCount && now + POLL_US < next) next = now + POLL_US;
    if (next > now) hal_delay_us(next - now);
    __lab_service();
    if (!anyActive()) {
      double rest = end - hal_micros();
      if (rest > 0) hal_delay_us(rest);
      break;
    }
  }
}

static void addPinIsr(uint8_t pin, void (*fn)(void), void (*fnArg)(void*), void* arg, int mode) {
  detachInterrupt(pin);
  if (pinIsrCount >= MAX_ISR) return;
  pinIsrs[pinIsrCount++] = {pin, mode & CHANGE, hal_digital_read(pin), fn, fnArg, arg};
}

void attachInterrupt(uint8_t pin, void (*isr)(void), int mode) { addPinIsr(pin, isr, nullptr, nullptr, mode); }
void attachInterruptArg(uint8_t pin, void (*isr)(void*), void* arg, int mode) { addPinIsr(pin, nullptr, isr, arg, mode); }
void detachInterrupt(uint8_t pin) {
  for (int k = 0; k < pinIsrCount; k++)
    if (pinIsrs[k].pin == pin) {
      pinIsrs[k] = pinIsrs[--pinIsrCount];
      return;
    }
}
void noInterrupts() { masked++; }
void interrupts() {
  if (masked > 0) masked--;
}

hw_timer_t* timerBegin(uint32_t frequency) {
  for (auto& t : timers)
    if (!t.used) {
      t = hw_timer_s{};
      t.used = true;
      t.freq = frequency ? frequency : 1000000;
      t.running = true;
      t.startUs = hal_micros();
      return &t;
    }
  return nullptr;
}
void timerEnd(hw_timer_t* t) {
  if (t) t->used = false;
}
void timerStart(hw_timer_t* t) {
  if (!t || t->running) return;
  t->running = true;
  t->startUs = hal_micros() - t->pausedTicks * 1e6 / t->freq;
  armTimer(t);
}
void timerStop(hw_timer_t* t) {
  if (!t || !t->running) return;
  t->pausedTicks = (hal_micros() - t->startUs) * t->freq / 1e6;
  t->running = false;
}
void timerRestart(hw_timer_t* t) {
  if (!t) return;
  t->startUs = hal_micros();
  t->pausedTicks = 0;
  armTimer(t);
}
void timerWrite(hw_timer_t* t, uint64_t v) {
  if (!t) return;
  t->startUs = hal_micros() - (double)v * 1e6 / t->freq;
  t->pausedTicks = (double)v;
  armTimer(t);
}
uint64_t timerRead(hw_timer_t* t) {
  if (!t) return 0;
  return (uint64_t)(t->running ? (hal_micros() - t->startUs) * t->freq / 1e6 : t->pausedTicks);
}
uint64_t timerReadMicros(hw_timer_t* t) { return t ? (uint64_t)((double)timerRead(t) * 1e6 / t->freq) : 0; }
uint64_t timerReadMillis(hw_timer_t* t) { return t ? (uint64_t)((double)timerRead(t) * 1e3 / t->freq) : 0; }
double timerReadSeconds(hw_timer_t* t) { return t ? (double)timerRead(t) / t->freq : 0; }
void timerAttachInterrupt(hw_timer_t* t, void (*isr)(void)) {
  if (t) t->fn = isr;
}
void timerAttachInterruptArg(hw_timer_t* t, void (*isr)(void*), void* arg) {
  if (!t) return;
  t->fnArg = isr;
  t->arg = arg;
}
void timerDetachInterrupt(hw_timer_t* t) {
  if (!t) return;
  t->fn = nullptr;
  t->fnArg = nullptr;
}
void timerAlarm(hw_timer_t* t, uint64_t alarm_value, bool autoreload, uint64_t reload_count) {
  if (!t) return;
  t->alarm = alarm_value;
  t->autoreload = autoreload;
  t->reloadCount = reload_count;
  t->fired = 0;
  t->alarmOn = alarm_value > 0;
  armTimer(t);
}

// Wi-Fi y MQTT: se compilan en el mismo objeto de la HAL.
#include "Net.cpp"
