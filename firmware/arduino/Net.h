// ESP32 Virtual Lab — Wi-Fi (WiFi.h de arduino-esp32) y MQTT (PubSubClient) simulados.
// La radio, el DHCP y el broker los pone el laboratorio (router del banco); aquí está la API.
#pragma once
#include "Arduino.h"

extern "C" {
HAL_IMPORT("net_wifi_begin") void hal_wifi_begin(const char* ssid, int ssidLen, const char* pass, int passLen);
HAL_IMPORT("net_wifi_status") int hal_wifi_status(void);
HAL_IMPORT("net_wifi_disconnect") void hal_wifi_disconnect(void);
HAL_IMPORT("net_wifi_rssi") int hal_wifi_rssi(void);
HAL_IMPORT("net_wifi_ip") int hal_wifi_ip(char* buf, int len);
HAL_IMPORT("net_wifi_ssid") int hal_wifi_ssid(char* buf, int len);
HAL_IMPORT("net_wifi_scan") int hal_wifi_scan(void);
HAL_IMPORT("net_wifi_scan_item") int hal_wifi_scan_item(int i, char* ssid, int len, int* rssi, int* channel);
HAL_IMPORT("net_csi_enable") void hal_csi_enable(int rateHz);
HAL_IMPORT("net_csi_read") int hal_csi_read(int8_t* buf, int cap, int* rssi, uint32_t* tMs);
HAL_IMPORT("net_mqtt_connect") int hal_mqtt_connect(const char* id, int idLen, const char* host, int hostLen, int port, int clean, const char* user, int userLen,
                                                     const char* pass, int passLen, const char* wTopic, int wTopicLen, const uint8_t* wMsg, int wMsgLen,
                                                     int wQos, int wRetain, int* rc);
HAL_IMPORT("net_mqtt_sub") int hal_mqtt_sub(int h, const char* topic, int len, int qos);
HAL_IMPORT("net_mqtt_unsub") void hal_mqtt_unsub(int h, const char* topic, int len);
HAL_IMPORT("net_mqtt_pub") int hal_mqtt_pub(int h, const char* topic, int tLen, const uint8_t* payload, int pLen, int qos, int retain);
HAL_IMPORT("net_mqtt_check") int hal_mqtt_check(int h, char* topic, int topicCap, uint8_t* payload, int payloadCap, int* payloadLen);
HAL_IMPORT("net_mqtt_connected") int hal_mqtt_connected(int h);
HAL_IMPORT("net_mqtt_disconnect") void hal_mqtt_disconnect(int h);
}

/* ───────────── WiFi.h ───────────── */

typedef enum {
  WL_IDLE_STATUS = 0,
  WL_NO_SSID_AVAIL = 1,
  WL_SCAN_COMPLETED = 2,
  WL_CONNECTED = 3,
  WL_CONNECT_FAILED = 4,
  WL_CONNECTION_LOST = 5,
  WL_DISCONNECTED = 6,
} wl_status_t;

typedef enum { WIFI_OFF = 0, WIFI_STA = 1, WIFI_AP = 2, WIFI_AP_STA = 3 } wifi_mode_t;

class IPAddress {
 public:
  IPAddress() : b_{0, 0, 0, 0} {}
  IPAddress(uint8_t a, uint8_t b, uint8_t c, uint8_t d) : b_{a, b, c, d} {}
  explicit IPAddress(const char* s);
  uint8_t operator[](int i) const { return b_[i & 3]; }
  String toString() const;
  operator String() const { return toString(); }
  bool operator==(const IPAddress& o) const { return memcmp(b_, o.b_, 4) == 0; }

 private:
  uint8_t b_[4];
};

class WiFiClass {
 public:
  wl_status_t begin(const char* ssid, const char* pass = nullptr);
  wl_status_t status();
  bool isConnected() { return status() == WL_CONNECTED; }
  bool disconnect(bool wifioff = false, bool eraseap = false);
  bool mode(wifi_mode_t m);
  wifi_mode_t getMode() { return mode_; }
  IPAddress localIP();
  IPAddress gatewayIP() { return IPAddress(192, 168, 4, 1); }
  IPAddress subnetMask() { return IPAddress(255, 255, 255, 0); }
  int8_t RSSI() { return (int8_t)hal_wifi_rssi(); }
  String SSID();
  String macAddress() { return String("24:0A:C4:00:00:02"); }
  bool setHostname(const char*) { return true; }
  bool setAutoReconnect(bool) { return true; }
  int16_t scanNetworks();
  String SSID(uint8_t i);
  int32_t RSSI(uint8_t i);
  int32_t channel(uint8_t i);

  /**
   * CSI (extensión del laboratorio; en el ESP32 real: esp_wifi_set_csi_rx_cb + ping al router).
   * enableCSI() hace ping al router a rateHz paquetes/s. readCSI() espera al siguiente paquete y
   * copia su CSI (128 bytes: pares imag, real de las subportadoras 0…31, −32…−1). Devuelve los
   * bytes copiados, o 0 si la placa no está conectada.
   */
  void enableCSI(int rateHz = 50) { hal_csi_enable(rateHz); }
  int readCSI(int8_t* buf, int cap, int* rssi = nullptr, uint32_t* tMs = nullptr) {
    int r = 0;
    uint32_t t = 0;
    int n = hal_csi_read(buf, cap, &r, &t);
    if (rssi) *rssi = r;
    if (tMs) *tMs = t;
    return n;
  }

 private:
  wifi_mode_t mode_ = WIFI_STA;
};
extern WiFiClass WiFi;

/** Conexión TCP: en el laboratorio solo sirve de transporte para PubSubClient. */
class Client {};
class WiFiClient : public Client {};

/* ───────────── PubSubClient ───────────── */

#define MQTT_CONNECTION_TIMEOUT -4
#define MQTT_CONNECTION_LOST -3
#define MQTT_CONNECT_FAILED -2
#define MQTT_DISCONNECTED -1
#define MQTT_CONNECTED 0
#define MQTT_CONNECT_BAD_PROTOCOL 1
#define MQTT_CONNECT_BAD_CLIENT_ID 2
#define MQTT_CONNECT_UNAVAILABLE 3
#define MQTT_CONNECT_BAD_CREDENTIALS 4
#define MQTT_CONNECT_UNAUTHORIZED 5
#define MQTT_MAX_PACKET_SIZE 256

typedef void (*MQTT_CALLBACK_SIGNATURE)(char*, uint8_t*, unsigned int);

class PubSubClient {
 public:
  PubSubClient() {}
  explicit PubSubClient(Client&) {}
  PubSubClient& setClient(Client&) { return *this; }
  PubSubClient& setServer(const char* domain, uint16_t port);
  PubSubClient& setServer(IPAddress ip, uint16_t port);
  PubSubClient& setCallback(MQTT_CALLBACK_SIGNATURE cb) {
    cb_ = cb;
    return *this;
  }
  bool setBufferSize(uint16_t size);
  uint16_t getBufferSize() { return bufSize_; }
  PubSubClient& setKeepAlive(uint16_t) { return *this; }
  PubSubClient& setSocketTimeout(uint16_t) { return *this; }

  bool connect(const char* id) { return connect(id, nullptr, nullptr, nullptr, 0, false, nullptr, true); }
  bool connect(const char* id, const char* user, const char* pass) { return connect(id, user, pass, nullptr, 0, false, nullptr, true); }
  bool connect(const char* id, const char* willTopic, uint8_t willQos, bool willRetain, const char* willMessage) {
    return connect(id, nullptr, nullptr, willTopic, willQos, willRetain, willMessage, true);
  }
  bool connect(const char* id, const char* user, const char* pass, const char* willTopic, uint8_t willQos, bool willRetain, const char* willMessage,
               bool cleanSession = true);
  void disconnect();
  bool publish(const char* topic, const char* payload) { return publish(topic, (const uint8_t*)payload, strlen(payload), false); }
  bool publish(const char* topic, const char* payload, bool retained) { return publish(topic, (const uint8_t*)payload, strlen(payload), retained); }
  bool publish(const char* topic, const uint8_t* payload, unsigned int len) { return publish(topic, payload, len, false); }
  bool publish(const char* topic, const uint8_t* payload, unsigned int len, bool retained);
  bool subscribe(const char* topic, uint8_t qos = 0);
  bool unsubscribe(const char* topic);
  bool loop();
  bool connected();
  int state() { return state_; }

 private:
  char host_[64] = {0};
  uint16_t port_ = 1883;
  MQTT_CALLBACK_SIGNATURE cb_ = nullptr;
  int h_ = 0;
  int state_ = MQTT_DISCONNECTED;
  uint16_t bufSize_ = MQTT_MAX_PACKET_SIZE;
  uint8_t* buf_ = nullptr;
};
