/**
 * Firmware del robot araña (Arduino C++ para el ESP32): marcha, cinemática inversa, sensor de
 * suelo, IMU, ojos y la IA aprendida, hablando con el hardware solo por I2C y GPIO.
 *
 * Los 6 números del modelo de IA se copian de src/robot/aiModel.json al generar el código: si se
 * reentrena (npm run train:spider), el firmware cambia con él.
 */
import model from '../robot/aiModel.json';

const f = (x: number) => x.toFixed(4);

export const SPIDER_INO = String.raw`// Robot araña hexápodo: firmware del ESP32.
//
// Hardware (ver docs/proyectos/robot-arana.md):
//   I2C (GPIO21 SDA, GPIO22 SCL): PCA9685 0x40 (patas izquierdas) y 0x41 (derechas),
//     MPU6050 0x68 (inclinación) y VL53L0X 0x29 (láser de suelo, 20° hacia abajo).
//   Ojos HC-SR04: izquierdo TRIG 5 / ECHO 18, derecho TRIG 17 / ECHO 19 (ECHO con divisor).
//   18 servos MG90S: canal 3·pata + articulación (cadera, fémur, tibia) de cada PCA9685.
//
// Qué hace, en cada ciclo:
//   1. Lee la inclinación (MPU6050), el láser (VL53L0X) y, por turnos, los ojos (HC-SR04).
//   2. Calcula la altura del terreno delante con esos datos y los ángulos que ha mandado.
//   3. Decide con la IA aprendida: marcha normal, terreno difícil o rodear.
//   4. Marcha en trípode: dónde va cada pie, cinemática inversa y pulsos a los PCA9685 (50 Hz).
// Por la consola serie, una línea JSON cada medio segundo.
#include <Wire.h>
#include <math.h>

/* ---------- Pines y direcciones ---------- */
const int TRIG_IZQ = 5, ECHO_IZQ = 18, TRIG_DER = 17, ECHO_DER = 19;
const uint8_t PCA_IZQ = 0x40, PCA_DER = 0x41, MPU = 0x68, LASER = 0x29;

/* ---------- Geometría (m) ---------- */
const float COXA = 0.03, FEMUR = 0.06, TIBIA = 0.09, PIE_R = 0.008;
const float ANCLA_X[6] = {0.075, 0.0, -0.075, 0.075, 0.0, -0.075};
const float ANCLA_Z[6] = {-0.05, -0.06, -0.05, 0.05, 0.06, 0.05};
const float LIM_MIN[3] = {-1.3, -1.45, -2.8}, LIM_MAX[3] = {1.3, 1.45, 0.0};
float guinada[6];  // orientación de reposo de cada pata

/* ---------- Servos: 1500 us al centro, 2000 us por 180°; la tibia montada a -90° ---------- */
const float CENTRO_US = 1500.0, US_POR_RAD = 2000.0 / PI;
const float DESFASE[3] = {0.0, 0.0, -PI / 2};
const float PERIODO_US = 1e6 / (25e6 / (4096.0 * 122));  // PRE_SCALE = 121: 50 Hz

/* ---------- Marchas ---------- */
struct Marcha { float altura, separacion, levantar, periodo; };
const Marcha NORMAL = {0.075, 0.10, 0.035, 0.8};
const Marcha TERRENO = {0.095, 0.09, 0.055, 0.8};
const int TRIPODE_A[3] = {0, 4, 2};

/* ---------- IA: aprendida en la física (npm run train:spider, ${model.trials} pruebas) ---------- */
// P(pasa | altura vista en cm) = 1 / (1 + e^-(a + b * altura)); esfuerzo = servos saturados de media.
const float A_NORMAL = ${f(model.gaits.normal.a)}, B_NORMAL = ${f(model.gaits.normal.b)}, ESF_NORMAL = ${f(model.gaits.normal.saturation)};
const float A_TERRENO = ${f(model.gaits.terreno.a)}, B_TERRENO = ${f(model.gaits.terreno.b)}, ESF_TERRENO = ${f(model.gaits.terreno.saturation)};
const float PESO_ESFUERZO = 0.5, UTIL_RODEAR = 0.4;

/* ---------- Percepción ---------- */
const float LASER_X = 0.094, LASER_Y = -0.006, LASER_INC = -20.0 * PI / 180;
const float MIRAR_DESDE = 0.03;   // m: levanta el cuerpo para mirar
const float CANTO_DESDE = 0.015;  // m: el láser marca el canto
const float DECIDIR_A = 0.19;     // m del centro del cuerpo al canto
const float VEL = 0.08, VEL_MIRAR = 0.03, GIRO = 0.7;
const float OJO_CERCA = 0.25, OJO_PRUDENTE = 0.5;

/* ---------- Estado ---------- */
float fase = 0, vx = 0, giro = 0;
Marcha marcha = NORMAL;
bool marchaTerreno = false;
float angulo[6][3];                     // ángulos mandados (rad)
float arriba[3] = {0, 1, 0};            // vertical vista desde el cuerpo (x adelante, y arriba, z derecha)
float laserM = -1;                      // última distancia del láser (m), -1 sin medida
float ojo[2] = {4, 4};                  // distancias de los ojos (m)
unsigned long tMarcha = 0, tControl = 0, tSerie = 0, tImuUs = 0;
int turnoOjo = 0;

enum Etapa { ANDANDO, MIRANDO, CRUZANDO, RODEANDO, PARED };
const char* NOMBRE_ETAPA[] = {"andando", "mirando", "cruzando", "rodeando", "pared"};
Etapa etapa = ANDANDO;
float canto = -1;           // distancia estimada al canto (m), -1 si no hay
float vistaMax = 0;         // altura máxima vista (m)
float historia[80]; float historiaT[80]; int nHist = 0;
float mirandoDesde = 0, hasta = 0, ladoGiro = 0, alturaDecidida = 0;
const char* ultimaDecision = "";
float pNormal = 0, pTerreno = 0;

/* ---------- I2C ---------- */
void escribir8(uint8_t dir, uint8_t reg, uint8_t v) {
  Wire.beginTransmission(dir);
  Wire.write(reg);
  Wire.write(v);
  Wire.endTransmission();
}
uint8_t leer8(uint8_t dir, uint8_t reg) {
  Wire.beginTransmission(dir);
  Wire.write(reg);
  Wire.endTransmission(false);
  Wire.requestFrom(dir, (uint8_t)1);
  return Wire.read();
}

/* ---------- PCA9685 ---------- */
void pcaIniciar(uint8_t dir) {
  escribir8(dir, 0x00, 0x10);  // MODE1: dormido para poder cambiar el preescalador
  escribir8(dir, 0xFE, 121);   // 25 MHz / (4096 * 122) = 50 Hz
  escribir8(dir, 0x00, 0x20);  // despierto, con autoincremento
  delayMicroseconds(500);      // el oscilador tarda 500 us en arrancar
}
// Manda los 9 servos de un PCA9685 (3 patas) en una sola transacción.
void pcaEnviar(uint8_t dir, int primeraPata) {
  Wire.beginTransmission(dir);
  Wire.write(0x06);  // LED0_ON_L; el autoincremento recorre los 9 canales
  for (int p = primeraPata; p < primeraPata + 3; p++)
    for (int a = 0; a < 3; a++) {
      float us = CENTRO_US + (angulo[p][a] - DESFASE[a]) * US_POR_RAD;
      uint16_t cuenta = (uint16_t)(us / PERIODO_US * 4096.0 + 0.5);
      Wire.write(0); Wire.write(0);                       // ON = 0
      Wire.write(cuenta & 0xFF); Wire.write(cuenta >> 8); // OFF
    }
  Wire.endTransmission();
}

/* ---------- Cinemática ---------- */
void directa(int p, const float* a, float* pie) {
  float g = guinada[p] + a[0];
  float alcance = COXA + FEMUR * cos(a[1]) + TIBIA * cos(a[1] + a[2]);
  pie[0] = ANCLA_X[p] + cos(g) * alcance;
  pie[1] = FEMUR * sin(a[1]) + TIBIA * sin(a[1] + a[2]);
  pie[2] = ANCLA_Z[p] - sin(g) * alcance;
}
void inversa(int p, const float* pie, float* a) {
  float dx = pie[0] - ANCLA_X[p], dz = pie[2] - ANCLA_Z[p];
  float g = atan2(-dz, dx);
  a[0] = atan2(sin(g - guinada[p]), cos(g - guinada[p]));
  float r = sqrt(dx * dx + dz * dz) - COXA, h = pie[1];
  float D = sqrt(r * r + h * h);
  float dmax = FEMUR + TIBIA - 1e-4, dmin = fabs(FEMUR - TIBIA) + 1e-4;
  if (D > dmax) D = dmax;
  if (D < dmin) D = dmin;
  float a1 = atan2(h, r);
  float a2 = acos(constrain((FEMUR * FEMUR + D * D - TIBIA * TIBIA) / (2 * FEMUR * D), -1.0, 1.0));
  float rodilla = acos(constrain((FEMUR * FEMUR + TIBIA * TIBIA - D * D) / (2 * FEMUR * TIBIA), -1.0, 1.0));
  a[1] = a1 + a2;
  a[2] = -(PI - rodilla);
}
float suave(float u) { u = constrain(u, 0.0, 1.0); return u * u * (3 - 2 * u); }
bool enA(int p) { return p == 0 || p == 4 || p == 2; }

// Marcha en trípode: dónde va el pie p en la fase f (ver src/robot/spider.ts, footTarget).
void objetivoPie(int p, float f, float* pie) {
  float g = guinada[p];
  float n[3] = {(float)(ANCLA_X[p] + cos(g) * marcha.separacion), -marcha.altura, (float)(ANCLA_Z[p] - sin(g) * marcha.separacion)};
  float ph = fmod(f + (enA(p) ? 0 : 0.5), 1.0);
  float mx = vx + giro * n[2], mz = -giro * n[0];
  float media = marcha.periodo / 2, sx = mx * media, sz = mz * media;
  if (ph < 0.5) {
    float u = ph / 0.5;
    pie[0] = n[0] + sx * (0.5 - u); pie[1] = n[1]; pie[2] = n[2] + sz * (0.5 - u);
    return;
  }
  float u = (ph - 0.5) / 0.5;
  float mueve = (fabs(sx) + fabs(sz)) > 1e-4 ? 1 : 0;
  float sube = suave(fmin(1.0, fmin(u / 0.25, (1 - u) / 0.25)));
  float avanza = suave((u - 0.2) / 0.6) - 0.5;
  pie[0] = n[0] + sx * avanza; pie[1] = n[1] + mueve * marcha.levantar * sube; pie[2] = n[2] + sz * avanza;
}

/* ---------- MPU6050: la vertical con un filtro complementario ---------- */
// Cada lectura (≈ 500 Hz) mezcla la vertical girada con el giroscopio con un poco de la del
// acelerómetro, que al andar lleva las sacudidas del paso.
const float PESO_ACEL = 0.004;
void imuIniciar() {
  escribir8(MPU, 0x6B, 0x00);  // despertar
  escribir8(MPU, 0x1C, 0x00);  // ±2 g
  escribir8(MPU, 0x1B, 0x00);  // ±250 °/s
}
void imuLeer(float dt) {
  Wire.beginTransmission(MPU);
  Wire.write(0x3B);
  Wire.endTransmission(false);
  Wire.requestFrom(MPU, (uint8_t)14);
  int16_t v[7];
  for (int i = 0; i < 7; i++) { int hi = Wire.read(); int lo = Wire.read(); v[i] = (int16_t)((hi << 8) | lo); }
  // Ejes del MPU: X adelante, Y izquierda, Z arriba. Cuerpo: x adelante, y arriba, z derecha.
  float ab[3] = {v[0] / 16384.0f, v[2] / 16384.0f, -v[1] / 16384.0f};
  const float GRAD = (float)(PI / 180);
  float w[3] = {v[4] / 131.0f * GRAD, v[6] / 131.0f * GRAD, -v[5] / 131.0f * GRAD};
  // La vertical gira al revés que el cuerpo: u' = u - (w x u) dt.
  float c[3] = {w[1] * arriba[2] - w[2] * arriba[1], w[2] * arriba[0] - w[0] * arriba[2], w[0] * arriba[1] - w[1] * arriba[0]};
  float n = sqrt(ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2]);
  for (int i = 0; i < 3; i++) arriba[i] = (1 - PESO_ACEL) * (arriba[i] - c[i] * dt) + PESO_ACEL * (n > 0.1 ? ab[i] / n : arriba[i]);
  n = sqrt(arriba[0] * arriba[0] + arriba[1] * arriba[1] + arriba[2] * arriba[2]);
  for (int i = 0; i < 3; i++) arriba[i] /= n;
}

/* ---------- VL53L0X: una medida cada 33 ms, sin bloquear ---------- */
void laserMedir() { escribir8(LASER, 0x00, 0x01); }  // SYSRANGE_START
void laserLeer() {
  if ((leer8(LASER, 0x13) & 0x07) == 0) return;  // RESULT_INTERRUPT_STATUS
  Wire.beginTransmission(LASER);
  Wire.write(0x1E);  // RESULT_RANGE_STATUS + 10
  Wire.endTransmission(false);
  Wire.requestFrom(LASER, (uint8_t)2);
  int mm = (Wire.read() << 8) | Wire.read();
  escribir8(LASER, 0x0B, 0x01);  // SYSTEM_INTERRUPT_CLEAR
  laserM = mm >= 8190 ? -1 : mm / 1000.0;
  laserMedir();
}

/* ---------- HC-SR04 ---------- */
float sonar(int trig, int echo) {
  digitalWrite(trig, LOW); delayMicroseconds(2);
  digitalWrite(trig, HIGH); delayMicroseconds(10);
  digitalWrite(trig, LOW);
  unsigned long us = pulseIn(echo, HIGH, 26000);  // hasta ≈ 4,4 m
  return us == 0 ? 4.0 : us / 5830.0;            // 343 m/s, ida y vuelta
}

/* ---------- Percepción: altura del terreno delante ---------- */
float dot3(const float* a, const float* b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
bool alturaDelante(float* altura, float* delante) {
  if (laserM < 0) return false;
  float punto[3] = {(float)(LASER_X + laserM * cos(LASER_INC)), (float)(LASER_Y + laserM * sin(LASER_INC)), 0};
  // Adelante en horizontal: x del cuerpo sin su componente vertical.
  float ax[3] = {1, 0, 0}, k = dot3(ax, arriba);
  float fh[3] = {1 - k * arriba[0], -k * arriba[1], -k * arriba[2]};
  float nf = sqrt(dot3(fh, fh));
  for (int i = 0; i < 3; i++) fh[i] /= nf;
  // Plano de los pies apoyados (el grupo en la primera mitad de su ciclo), con los ángulos mandados.
  bool apoyaA = fase < 0.5;
  float suelo = 0; int n = 0;
  for (int p = 0; p < 6; p++) {
    if (enA(p) != apoyaA) continue;
    float pie[3];
    directa(p, angulo[p], pie);
    suelo += dot3(pie, arriba) - PIE_R;
    n++;
  }
  *altura = dot3(punto, arriba) - suelo / n;
  *delante = dot3(punto, fh);
  return true;
}
// Máximo de lo visto en los últimos segundos (mediana de 3 contra el ruido).
void recordar(float t, float h, float ventana) {
  if (nHist == 80) { for (int i = 1; i < 80; i++) { historia[i - 1] = historia[i]; historiaT[i - 1] = historiaT[i]; } nHist--; }
  historia[nHist] = h; historiaT[nHist] = t; nHist++;
  int quitar = 0;
  while (quitar < nHist && historiaT[quitar] < t - ventana) quitar++;
  if (quitar) { for (int i = quitar; i < nHist; i++) { historia[i - quitar] = historia[i]; historiaT[i - quitar] = historiaT[i]; } nHist -= quitar; }
}
float obstaculo() {
  float mejor = 0;
  for (int i = 1; i + 1 < nHist; i++) {
    float a = historia[i - 1], b = historia[i], c = historia[i + 1];
    float m = fmax(fmin(a, b), fmin(fmax(a, b), c));
    if (m > mejor) mejor = m;
  }
  return nHist < 3 ? 0 : mejor;
}

/* ---------- IA ---------- */
float sigmoide(float x) { return 1.0 / (1.0 + exp(-x)); }
// 0 = normal, 1 = terreno difícil, 2 = rodear: la opción de más utilidad.
int decidir(float altura) {
  float cm = altura * 100;
  pNormal = sigmoide(A_NORMAL + B_NORMAL * cm);
  pTerreno = sigmoide(A_TERRENO + B_TERRENO * cm);
  float uN = pNormal - PESO_ESFUERZO * ESF_NORMAL, uT = pTerreno - PESO_ESFUERZO * ESF_TERRENO;
  if (uN >= uT && uN >= UTIL_RODEAR) return 0;
  if (uT >= UTIL_RODEAR) return 1;
  return 2;
}
void reiniciarAcercamiento() { etapa = ANDANDO; canto = -1; nHist = 0; marcha = NORMAL; marchaTerreno = false; }

// Un ciclo de control (20 Hz).
void controlar(float t, float dt) {
  if (etapa == RODEANDO) {
    if (t < hasta - 2.3) { vx = -0.05; giro = 0; return; }
    if (t < hasta) { vx = 0; giro = GIRO; return; }
    reiniciarAcercamiento();
  }
  if (canto >= 0 || etapa == CRUZANDO) canto -= vx * dt;  // odometría
  if (etapa == CRUZANDO) {
    if (canto > -0.35 && t < hasta) { vx = VEL; giro = 0; return; }
    reiniciarAcercamiento();
  }
  // Ojos: algo a menos de 25 cm, girar (manteniendo el lado elegido).
  float cerca = fmin(ojo[0], ojo[1]);
  if (cerca > OJO_PRUDENTE) ladoGiro = 0;
  if (cerca < OJO_CERCA) {
    if (ladoGiro == 0) ladoGiro = ojo[0] >= ojo[1] ? 1 : -1;
    reiniciarAcercamiento();
    etapa = PARED; vx = 0; giro = ladoGiro * GIRO;
    return;
  }
  if (etapa == PARED) etapa = ANDANDO;
  // Suelo: mirar, decidir.
  float h, delante;
  bool hay = alturaDelante(&h, &delante);
  if (hay && canto < 0 && etapa == ANDANDO && h > CANTO_DESDE) canto = delante;
  if (hay && (etapa == ANDANDO || t - mirandoDesde >= 0.4)) recordar(t, h, 4);
  if (etapa == ANDANDO && obstaculo() >= MIRAR_DESDE) {
    etapa = MIRANDO; mirandoDesde = t; nHist = 0;
    marcha = TERRENO;  // cuerpo alto para ver por encima
  }
  if (canto >= 0 && canto <= DECIDIR_A && (etapa == ANDANDO || t - mirandoDesde >= 0.6)) {
    alturaDecidida = obstaculo();
    int d = decidir(alturaDecidida);
    if (d == 2) { etapa = RODEANDO; hasta = t + 3.3; marcha = NORMAL; marchaTerreno = false; ultimaDecision = "rodear"; vx = -0.05; giro = 0; return; }
    ultimaDecision = d == 1 ? "terreno" : "normal";
    vx = VEL; giro = 0;
    // Con la marcha normal no hay nada que mantener: sigue andando con los ojos atentos.
    if (d == 0) { reiniciarAcercamiento(); return; }
    etapa = CRUZANDO; hasta = t + 10;
    marchaTerreno = true; marcha = TERRENO;
    return;
  }
  if (etapa == MIRANDO) { vx = VEL_MIRAR; giro = 0; return; }
  etapa = ANDANDO; marcha = NORMAL; vx = VEL; giro = 0;
}

void setup() {
  Serial.begin(115200);
  pinMode(TRIG_IZQ, OUTPUT); pinMode(TRIG_DER, OUTPUT);
  pinMode(ECHO_IZQ, INPUT); pinMode(ECHO_DER, INPUT);
  Wire.begin(21, 22, 400000);
  for (int p = 0; p < 6; p++) guinada[p] = atan2(-ANCLA_Z[p], ANCLA_X[p]);
  Serial.printf("MPU6050 WHO_AM_I = 0x%02X, VL53L0X modelo = 0x%02X\n", leer8(MPU, 0x75), leer8(LASER, 0xC0));
  pcaIniciar(PCA_IZQ);
  pcaIniciar(PCA_DER);
  imuIniciar();
  laserMedir();
  // De pie: cada pie en su sitio de reposo.
  for (int p = 0; p < 6; p++) { float pie[3]; objetivoPie(p, 0, pie); inversa(p, pie, angulo[p]); }
  pcaEnviar(PCA_IZQ, 0);
  pcaEnviar(PCA_DER, 3);
  Serial.println("{\"evento\":\"de pie\"}");
  delay(1000);
  tMarcha = tControl = tSerie = millis();
  tImuUs = micros();
}

void loop() {
  unsigned long ahora = millis();
  float t = ahora / 1000.0;
  // IMU en cada vuelta (≈ 500 Hz): el chasis vibra a decenas de Hz y, leído más despacio, el
  // giroscopio integra mal (aliasing) y la vertical deriva.
  unsigned long us = micros();
  imuLeer((us - tImuUs) / 1e6);
  tImuUs = us;
  laserLeer();
  if (ahora - tControl >= 50) {  // control a 20 Hz; un ojo cada vez (10 Hz cada uno)
    if (turnoOjo == 0) ojo[0] = sonar(TRIG_IZQ, ECHO_IZQ); else ojo[1] = sonar(TRIG_DER, ECHO_DER);
    turnoOjo ^= 1;
    controlar(t, (ahora - tControl) / 1000.0);
    tControl = ahora;
  }
  if (ahora - tMarcha >= 20) {  // servos a 50 Hz, como el PWM del PCA9685
    fase = fmod(fase + (ahora - tMarcha) / 1000.0 / marcha.periodo, 1.0);
    for (int p = 0; p < 6; p++) {
      float pie[3];
      objetivoPie(p, fase, pie);
      inversa(p, pie, angulo[p]);
      for (int a = 0; a < 3; a++) angulo[p][a] = constrain(angulo[p][a], LIM_MIN[a], LIM_MAX[a]);
    }
    pcaEnviar(PCA_IZQ, 0);
    pcaEnviar(PCA_DER, 3);
    tMarcha = ahora;
  }
  if (ahora - tSerie >= 500) {
    float h = 0, d = 0;
    bool hay = alturaDelante(&h, &d);
    Serial.printf("{\"t\":%.1f,\"etapa\":\"%s\",\"marcha\":\"%s\",\"laser_mm\":%d,\"altura_cm\":%.1f,\"ojos_cm\":[%.0f,%.0f],\"decision\":\"%s\",\"p_normal\":%.2f,\"p_terreno\":%.2f,\"vista_cm\":%.1f}\n",
                  t, NOMBRE_ETAPA[etapa], marchaTerreno || marcha.altura > 0.08 ? "terreno" : "normal", laserM < 0 ? -1 : (int)(laserM * 1000),
                  hay ? h * 100 : -1.0, ojo[0] * 100, ojo[1] * 100, ultimaDecision, pNormal, pTerreno, alturaDecidida * 100);
    tSerie = ahora;
  }
  delay(2);
}
`;
