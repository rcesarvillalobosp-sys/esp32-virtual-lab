// ESP32 Virtual Lab — implementación de WiFi y PubSubClient sobre la HAL del laboratorio.
#include "Net.h"

WiFiClass WiFi;

IPAddress::IPAddress(const char* s) : b_{0, 0, 0, 0} {
  int k = 0;
  unsigned v = 0;
  for (; *s && k < 4; s++) {
    if (*s == '.') {
      b_[k++] = (uint8_t)v;
      v = 0;
    } else if (*s >= '0' && *s <= '9') {
      v = v * 10 + (*s - '0');
    }
  }
  if (k < 4) b_[k] = (uint8_t)v;
}

String IPAddress::toString() const {
  char s[16];
  snprintf(s, sizeof s, "%u.%u.%u.%u", b_[0], b_[1], b_[2], b_[3]);
  return String(s);
}

wl_status_t WiFiClass::begin(const char* ssid, const char* pass) {
  hal_wifi_begin(ssid, (int)strlen(ssid), pass ? pass : "", pass ? (int)strlen(pass) : 0);
  return WL_DISCONNECTED;
}

wl_status_t WiFiClass::status() { return (wl_status_t)hal_wifi_status(); }

bool WiFiClass::disconnect(bool, bool) {
  hal_wifi_disconnect();
  return true;
}

bool WiFiClass::mode(wifi_mode_t m) {
  mode_ = m;
  return true;
}

IPAddress WiFiClass::localIP() {
  char s[16] = {0};
  hal_wifi_ip(s, sizeof s - 1);
  return IPAddress(s);
}

String WiFiClass::SSID() {
  char s[33] = {0};
  hal_wifi_ssid(s, sizeof s - 1);
  return String(s);
}

int16_t WiFiClass::scanNetworks() { return (int16_t)hal_wifi_scan(); }

String WiFiClass::SSID(uint8_t i) {
  char s[33] = {0};
  int rssi, ch;
  hal_wifi_scan_item(i, s, sizeof s - 1, &rssi, &ch);
  return String(s);
}

int32_t WiFiClass::RSSI(uint8_t i) {
  char s[33];
  int rssi = 0, ch = 0;
  hal_wifi_scan_item(i, s, sizeof s - 1, &rssi, &ch);
  return rssi;
}

int32_t WiFiClass::channel(uint8_t i) {
  char s[33];
  int rssi = 0, ch = 0;
  hal_wifi_scan_item(i, s, sizeof s - 1, &rssi, &ch);
  return ch;
}

/* ───────────── PubSubClient ───────────── */

PubSubClient& PubSubClient::setServer(const char* domain, uint16_t port) {
  strncpy(host_, domain, sizeof host_ - 1);
  port_ = port;
  return *this;
}

PubSubClient& PubSubClient::setServer(IPAddress ip, uint16_t port) {
  String s = ip.toString();
  return setServer(s.c_str(), port);
}

bool PubSubClient::setBufferSize(uint16_t size) {
  if (!size) return false;
  bufSize_ = size;
  free(buf_);
  buf_ = nullptr;
  return true;
}

static int len_(const char* s) { return s ? (int)strlen(s) : 0; }

bool PubSubClient::connect(const char* id, const char* user, const char* pass, const char* willTopic, uint8_t willQos, bool willRetain,
                           const char* willMessage, bool cleanSession) {
  if (!buf_) buf_ = (uint8_t*)malloc(bufSize_);
  int rc = MQTT_CONNECT_FAILED;
  h_ = hal_mqtt_connect(id, len_(id), host_, len_(host_), port_, cleanSession ? 1 : 0, user, user ? len_(user) : -1, pass, len_(pass), willTopic,
                        willTopic ? len_(willTopic) : -1, (const uint8_t*)willMessage, len_(willMessage), willQos, willRetain ? 1 : 0, &rc);
  // Códigos de red de la HAL (−1 sin Wi-Fi, −2 host inexistente, −3 tiempo agotado) → PubSubClient.
  state_ = rc == 0 ? MQTT_CONNECTED : rc == -3 ? MQTT_CONNECTION_TIMEOUT : rc < 0 ? MQTT_CONNECT_FAILED : rc;
  return state_ == MQTT_CONNECTED;
}

void PubSubClient::disconnect() {
  hal_mqtt_disconnect(h_);
  state_ = MQTT_DISCONNECTED;
}

bool PubSubClient::publish(const char* topic, const uint8_t* payload, unsigned int len, bool retained) {
  if (!connected()) return false;
  // Como la biblioteca real: el paquete (cabecera + tema + datos) debe caber en el búfer.
  if (len + strlen(topic) + 7 > bufSize_) return false;
  return hal_mqtt_pub(h_, topic, len_(topic), payload, (int)len, 0, retained ? 1 : 0) == 0;
}

bool PubSubClient::subscribe(const char* topic, uint8_t qos) {
  if (!connected() || qos > 1) return false;
  return hal_mqtt_sub(h_, topic, len_(topic), qos) <= 1;
}

bool PubSubClient::unsubscribe(const char* topic) {
  if (!connected()) return false;
  hal_mqtt_unsub(h_, topic, len_(topic));
  return true;
}

bool PubSubClient::connected() {
  if (state_ != MQTT_CONNECTED) return false;
  if (!hal_mqtt_connected(h_)) {
    state_ = MQTT_CONNECTION_LOST;
    return false;
  }
  return true;
}

bool PubSubClient::loop() {
  if (!connected()) return false;
  if (!buf_) buf_ = (uint8_t*)malloc(bufSize_);
  static char topic[256];
  int plen = 0;
  for (;;) {
    int tlen = hal_mqtt_check(h_, topic, sizeof topic - 1, buf_, bufSize_ - 1, &plen);
    if (tlen <= 0) break;
    topic[tlen] = 0;
    if (plen > bufSize_ - 1) continue;  // no cabe en el búfer: la biblioteca real lo descarta
    buf_[plen] = 0;
    if (cb_) cb_(topic, buf_, (unsigned)plen);
  }
  return true;
}
