// Copia de components/csi_presence del proyecto esp32-wifi-presence (v1.1.0), sin cambios.
// https://github.com/rcesarvillalobosp-sys/esp32-wifi-presence
/*
 * csi_presence — detección de presencia y movimiento a partir del CSI de Wi-Fi.
 *
 * Biblioteca en C99 portable, sin memoria dinámica ni dependencias del ESP-IDF: la usa el
 * firmware y se prueba en el ordenador (tests/). Entrada: las amplitudes de las subportadoras
 * de cada paquete; salida: estado (vacío / presencia / movimiento) con sus puntuaciones.
 *
 * Dos indicadores complementarios:
 *  - Movimiento: varianza, en una ventana de ~1 s, de la "turbulencia" del paquete, es decir,
 *    el coeficiente de variación de las amplitudes entre subportadoras (std/media). Es
 *    insensible a la ganancia automática (AGC) del receptor.
 *  - Presencia: distancia entre el perfil de amplitudes normalizado (media móvil de varios
 *    segundos) y el perfil de la sala vacía guardado en la calibración. Un cuerpo inmóvil
 *    cambia el multitrayecto de forma estable aunque no genere varianza.
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/** Subportadoras de un símbolo L-LTF de 20 MHz en el búfer del ESP32 (0…31, luego −32…−1). */
#define CSIP_MAX_SC 64
/** Paquetes máximos en la ventana de movimiento. */
#define CSIP_MOTION_WIN_MAX 200
/** Ventana máxima del filtro de Hampel (2·h + 1). */
#define CSIP_HAMPEL_MAX 15
/** Versión del bloque de calibración (para descartar calibraciones guardadas incompatibles). */
#define CSIP_CALIB_VERSION 1

typedef enum {
    CSIP_STATE_CALIBRATING = 0,
    CSIP_STATE_EMPTY,
    CSIP_STATE_PRESENCE,
    CSIP_STATE_MOTION,
} csip_state_t;

typedef struct {
    /** Paquetes por segundo esperados (ritmo del ping al router). */
    float packet_rate_hz;
    /** Paquetes en la ventana de movimiento (p. ej. 50 = 1 s a 50 Hz). */
    uint16_t motion_window;
    /** Constante de tiempo de la media móvil del perfil (paquetes; p. ej. 150 = 3 s). */
    uint16_t presence_window;
    /** Cada cuántos paquetes se toma una decisión (p. ej. 10 = 5 por segundo a 50 Hz). */
    uint16_t eval_every;
    /** Umbral = media + k·desviación de la puntuación con la sala vacía. */
    float motion_k;
    float presence_k;
    /** Umbrales mínimos (evitan umbrales absurdos si la calibración fue muy estable). */
    float motion_floor;
    float presence_floor;
    /** Histéresis: evaluaciones seguidas por encima para activar y por debajo para desactivar. */
    uint8_t on_count;
    uint8_t off_count;
    /** Tiempo que se mantiene "presencia" tras la última detección (ms). */
    uint32_t hold_ms;
    /** Filtro de Hampel sobre la turbulencia: semiventana y umbral en MAD (0 = desactivado). */
    uint8_t hampel_half;
    float hampel_threshold;
    /** Adaptación lenta del perfil de referencia mientras la sala está vacía (0 = desactivada). */
    float baseline_adapt;
} csip_config_t;

/** Calibración (sala vacía): se guarda en NVS para no repetirla en cada arranque. */
typedef struct {
    uint16_t version;
    uint16_t n_sc;
    float baseline[CSIP_MAX_SC];
    float motion_mean, motion_std, motion_threshold;
    float presence_mean, presence_std, presence_threshold;
} csip_calibration_t;

typedef struct {
    csip_state_t state;
    /** true si el estado cambió en este paquete. */
    bool changed;
    /** true si en este paquete se evaluó (cada eval_every paquetes). */
    bool evaluated;
    float turbulence;
    float motion_score;
    float presence_score;
    float motion_threshold;
    float presence_threshold;
    /** Progreso de la calibración (0–1) mientras dura. */
    float calibration_progress;
} csip_result_t;

typedef struct {
    csip_config_t cfg;
    csip_calibration_t cal;
    bool calibrated;
    uint8_t n_sel;
    uint8_t sel[CSIP_MAX_SC];

    /* Hampel: últimas turbulencias crudas. */
    float hampel_buf[CSIP_HAMPEL_MAX];
    uint8_t hampel_len, hampel_pos;

    /* Ventana de movimiento: turbulencias filtradas. */
    float win[CSIP_MOTION_WIN_MAX];
    uint16_t win_len, win_pos;

    /* Perfil normalizado (media móvil exponencial). */
    float ema[CSIP_MAX_SC];
    uint32_t ema_n;

    /* Calibración en curso. */
    uint32_t cal_total, cal_seen;
    double cal_profile[CSIP_MAX_SC];
    uint32_t cal_profile_n;
    double cal_m_sum, cal_m_sq, cal_p_sum, cal_p_sq;
    uint32_t cal_score_n;

    /* Decisión. */
    csip_state_t state;
    uint8_t above_m, below_m, above_p, below_p;
    bool motion_on, presence_on;
    uint32_t last_detect_ms;
    uint32_t packets;
    float last_motion, last_presence;
} csip_t;

/** Valores por defecto razonables para 50 paquetes/s en una habitación. */
void csip_default_config(csip_config_t *cfg);

/**
 * Inicializa el detector. `sc_mask` elige las subportadoras (n_sc entradas, true = usar); si es
 * NULL se usan las 52 de datos y piloto del L-LTF de 20 MHz (índices 1–26 y 38–63 del búfer),
 * excluyendo la de continua (0) y las de guarda (27–37). Devuelve 0 o −1 si la configuración no
 * es válida. Queda en estado CALIBRATING hasta llamar a csip_start_calibration o csip_load_calibration.
 */
int csip_init(csip_t *d, const csip_config_t *cfg, const bool *sc_mask, uint16_t n_sc);

/**
 * Amplitudes a partir del búfer de CSI del ESP32: pares de bytes con signo (imaginaria, real)
 * por subportadora. Devuelve el número de subportadoras escritas (como mucho max_sc).
 */
int csip_amplitudes(const int8_t *buf, int len, float *amp, int max_sc);

/** Empieza una calibración de n_packets paquetes con la sala vacía. */
void csip_start_calibration(csip_t *d, uint32_t n_packets);

/** Carga una calibración guardada; −1 si no es compatible. */
int csip_load_calibration(csip_t *d, const csip_calibration_t *cal);

/** Calibración vigente (para guardarla); NULL si no hay. */
const csip_calibration_t *csip_calibration(const csip_t *d);

/** Procesa un paquete. `amp` tiene n_sc amplitudes; `t_ms` es la hora del paquete. */
csip_result_t csip_process(csip_t *d, const float *amp, uint16_t n_sc, uint32_t t_ms);

/** Nombre del estado ("calibrando", "vacio", "presencia", "movimiento"). */
const char *csip_state_name(csip_state_t s);

/* Funciones internas expuestas para las pruebas. */
float csip_turbulence(const float *amp, const uint8_t *sel, uint8_t n_sel);
float csip_hampel(float *buf, uint8_t len, float x, float threshold);

#ifdef __cplusplus
}
#endif
