// Copia de components/csi_presence del proyecto esp32-wifi-presence (v1.1.0), sin cambios.
// https://github.com/rcesarvillalobosp-sys/esp32-wifi-presence
/*
 * csi_presence — implementación. Ver la descripción del algoritmo en csi_presence.h y en
 * docs/TEORIA.md.
 *
 * SPDX-License-Identifier: MIT
 */
#include "csi_presence.h"

#include <math.h>
#include <string.h>

#define EPS 1e-9f

void csip_default_config(csip_config_t *cfg)
{
    cfg->packet_rate_hz = 50.0f;
    cfg->motion_window = 50;      /* 1 s */
    cfg->presence_window = 150;   /* 3 s */
    cfg->eval_every = 10;         /* 5 decisiones por segundo */
    cfg->motion_k = 4.0f;
    cfg->presence_k = 5.0f;
    cfg->motion_floor = 1e-6f;
    cfg->presence_floor = 0.015f; /* 1,5 % de cambio medio del perfil */
    cfg->on_count = 2;
    cfg->off_count = 5;
    cfg->hold_ms = 5000;
    cfg->hampel_half = 3;         /* ventana de 7 */
    cfg->hampel_threshold = 3.0f;
    cfg->baseline_adapt = 0.0005f;
}

const char *csip_state_name(csip_state_t s)
{
    switch (s) {
    case CSIP_STATE_CALIBRATING: return "calibrando";
    case CSIP_STATE_EMPTY: return "vacio";
    case CSIP_STATE_PRESENCE: return "presencia";
    case CSIP_STATE_MOTION: return "movimiento";
    }
    return "?";
}

int csip_init(csip_t *d, const csip_config_t *cfg, const bool *sc_mask, uint16_t n_sc)
{
    if (!d || !cfg || n_sc == 0 || n_sc > CSIP_MAX_SC) return -1;
    if (cfg->motion_window < 4 || cfg->motion_window > CSIP_MOTION_WIN_MAX) return -1;
    if (cfg->presence_window < 1 || cfg->eval_every < 1) return -1;
    if (2u * cfg->hampel_half + 1u > CSIP_HAMPEL_MAX) return -1;
    memset(d, 0, sizeof(*d));
    d->cfg = *cfg;
    for (uint16_t i = 0; i < n_sc; i++) {
        bool use = sc_mask ? sc_mask[i] : ((i >= 1 && i <= 26) || (i >= 38 && i <= 63));
        if (use) d->sel[d->n_sel++] = (uint8_t)i;
    }
    if (d->n_sel < 4) return -1;
    d->cal.n_sc = n_sc;
    d->state = CSIP_STATE_CALIBRATING;
    return 0;
}

int csip_amplitudes(const int8_t *buf, int len, float *amp, int max_sc)
{
    int n = len / 2;
    if (n > max_sc) n = max_sc;
    for (int k = 0; k < n; k++) {
        float im = (float)buf[2 * k];
        float re = (float)buf[2 * k + 1];
        amp[k] = sqrtf(re * re + im * im);
    }
    return n;
}

float csip_turbulence(const float *amp, const uint8_t *sel, uint8_t n_sel)
{
    double s = 0, sq = 0;
    for (uint8_t i = 0; i < n_sel; i++) {
        double a = amp[sel[i]];
        s += a;
        sq += a * a;
    }
    double mean = s / n_sel;
    if (mean < EPS) return 0.0f;
    double var = sq / n_sel - mean * mean;
    if (var < 0) var = 0;
    return (float)(sqrt(var) / mean);
}

static void sort_small(float *v, uint8_t n)
{
    for (uint8_t i = 1; i < n; i++) {
        float x = v[i];
        int j = i - 1;
        while (j >= 0 && v[j] > x) {
            v[j + 1] = v[j];
            j--;
        }
        v[j + 1] = x;
    }
}

static float median(float *v, uint8_t n)
{
    sort_small(v, n);
    return (n & 1) ? v[n / 2] : 0.5f * (v[n / 2 - 1] + v[n / 2]);
}

float csip_hampel(float *buf, uint8_t len, float x, float threshold)
{
    float tmp[CSIP_HAMPEL_MAX];
    memcpy(tmp, buf, len * sizeof(float));
    float m = median(tmp, len);
    for (uint8_t i = 0; i < len; i++) tmp[i] = fabsf(buf[i] - m);
    float mad = 1.4826f * median(tmp, len);
    if (mad < EPS) return x;
    return fabsf(x - m) > threshold * mad ? m : x;
}

void csip_start_calibration(csip_t *d, uint32_t n_packets)
{
    if (n_packets < 4u * d->cfg.motion_window) n_packets = 4u * d->cfg.motion_window;
    d->calibrated = false;
    d->cal_total = n_packets;
    d->cal_seen = 0;
    memset(d->cal_profile, 0, sizeof(d->cal_profile));
    d->cal_profile_n = 0;
    d->cal_m_sum = d->cal_m_sq = d->cal_p_sum = d->cal_p_sq = 0;
    d->cal_score_n = 0;
    d->state = CSIP_STATE_CALIBRATING;
    d->motion_on = d->presence_on = false;
    d->above_m = d->below_m = d->above_p = d->below_p = 0;
    d->last_detect_ms = 0;
}

int csip_load_calibration(csip_t *d, const csip_calibration_t *cal)
{
    if (!cal || cal->version != CSIP_CALIB_VERSION || cal->n_sc != d->cal.n_sc) return -1;
    if (!(cal->motion_threshold > 0) || !(cal->presence_threshold > 0)) return -1;
    d->cal = *cal;
    d->calibrated = true;
    d->cal_total = 0;
    d->state = CSIP_STATE_EMPTY;
    for (uint8_t i = 0; i < d->n_sel; i++) d->ema[d->sel[i]] = cal->baseline[d->sel[i]];
    d->ema_n = d->cfg.presence_window;
    return 0;
}

const csip_calibration_t *csip_calibration(const csip_t *d)
{
    return d->calibrated ? &d->cal : 0;
}

static float window_variance(const csip_t *d)
{
    if (d->win_len < 2) return 0.0f;
    double s = 0;
    for (uint16_t i = 0; i < d->win_len; i++) s += d->win[i];
    double mean = s / d->win_len, v = 0;
    for (uint16_t i = 0; i < d->win_len; i++) {
        double e = d->win[i] - mean;
        v += e * e;
    }
    return (float)(v / (d->win_len - 1));
}

static float profile_distance(const csip_t *d)
{
    double diff = 0, base = 0;
    for (uint8_t i = 0; i < d->n_sel; i++) {
        uint8_t k = d->sel[i];
        diff += fabs((double)d->ema[k] - d->cal.baseline[k]);
        base += d->cal.baseline[k];
    }
    return base > EPS ? (float)(diff / base) : 0.0f;
}

static void finish_calibration(csip_t *d)
{
    csip_calibration_t *c = &d->cal;
    double n = d->cal_score_n > 0 ? d->cal_score_n : 1;
    c->version = CSIP_CALIB_VERSION;
    c->motion_mean = (float)(d->cal_m_sum / n);
    c->presence_mean = (float)(d->cal_p_sum / n);
    double vm = d->cal_m_sq / n - (double)c->motion_mean * c->motion_mean;
    double vp = d->cal_p_sq / n - (double)c->presence_mean * c->presence_mean;
    c->motion_std = (float)sqrt(vm > 0 ? vm : 0);
    c->presence_std = (float)sqrt(vp > 0 ? vp : 0);
    c->motion_threshold = fmaxf(d->cfg.motion_floor, c->motion_mean + d->cfg.motion_k * c->motion_std);
    c->presence_threshold = fmaxf(d->cfg.presence_floor, c->presence_mean + d->cfg.presence_k * c->presence_std);
    d->calibrated = true;
    d->cal_total = 0;
    d->state = CSIP_STATE_EMPTY;
}

/** Histéresis de un indicador: devuelve el nuevo estado activo/inactivo. */
static bool hysteresis(bool on, bool hit, uint8_t *above, uint8_t *below, uint8_t n_on, uint8_t n_off)
{
    if (hit) {
        *below = 0;
        if (*above < 255) (*above)++;
        if (!on && *above >= n_on) return true;
    } else {
        *above = 0;
        if (*below < 255) (*below)++;
        if (on && *below >= n_off) return false;
    }
    return on;
}

csip_result_t csip_process(csip_t *d, const float *amp, uint16_t n_sc, uint32_t t_ms)
{
    csip_result_t r;
    memset(&r, 0, sizeof(r));
    const csip_config_t *cfg = &d->cfg;
    if (n_sc < d->cal.n_sc) {
        /* Paquete incompleto: no se procesa. */
        r.state = d->state;
        r.motion_score = d->last_motion;
        r.presence_score = d->last_presence;
        r.motion_threshold = d->cal.motion_threshold;
        r.presence_threshold = d->cal.presence_threshold;
        return r;
    }
    d->packets++;

    /* 1. Turbulencia del paquete y filtro de Hampel (quita picos aislados de interferencia). */
    float t = csip_turbulence(amp, d->sel, d->n_sel);
    r.turbulence = t;
    uint8_t hw = (uint8_t)(2 * cfg->hampel_half + 1);
    if (cfg->hampel_half > 0) {
        d->hampel_buf[d->hampel_pos] = t;
        d->hampel_pos = (uint8_t)((d->hampel_pos + 1) % hw);
        if (d->hampel_len < hw) d->hampel_len++;
        if (d->hampel_len >= 3) t = csip_hampel(d->hampel_buf, d->hampel_len, t, cfg->hampel_threshold);
    }

    /* 2. Ventana de movimiento. */
    d->win[d->win_pos] = t;
    d->win_pos = (uint16_t)((d->win_pos + 1) % cfg->motion_window);
    if (d->win_len < cfg->motion_window) d->win_len++;

    /* 3. Perfil normalizado por la media del paquete (insensible a la AGC). */
    double s = 0;
    for (uint8_t i = 0; i < d->n_sel; i++) s += amp[d->sel[i]];
    double mean = s / d->n_sel;
    if (mean > EPS) {
        float alpha = 1.0f / (float)(d->ema_n + 1);
        float a_min = 1.0f / (float)cfg->presence_window;
        if (alpha < a_min) alpha = a_min;
        for (uint8_t i = 0; i < d->n_sel; i++) {
            uint8_t k = d->sel[i];
            float p = (float)(amp[k] / mean);
            d->ema[k] = d->ema_n == 0 ? p : d->ema[k] + alpha * (p - d->ema[k]);
        }
        d->ema_n++;
    }

    /* 4. Calibración: primera mitad, perfil de referencia; segunda mitad, estadística. */
    if (d->state == CSIP_STATE_CALIBRATING && d->cal_total > 0) {
        d->cal_seen++;
        uint32_t half = d->cal_total / 2;
        if (d->cal_seen <= half) {
            if (mean > EPS) {
                for (uint8_t i = 0; i < d->n_sel; i++) d->cal_profile[d->sel[i]] += amp[d->sel[i]] / mean;
                d->cal_profile_n++;
            }
            if (d->cal_seen == half && d->cal_profile_n > 0) {
                for (uint8_t i = 0; i < d->n_sel; i++) {
                    uint8_t k = d->sel[i];
                    d->cal.baseline[k] = (float)(d->cal_profile[k] / d->cal_profile_n);
                    d->ema[k] = d->cal.baseline[k];
                }
            }
        } else if ((d->packets % cfg->eval_every) == 0 && d->win_len == cfg->motion_window) {
            float m = window_variance(d);
            float p = profile_distance(d);
            d->cal_m_sum += m;
            d->cal_m_sq += (double)m * m;
            d->cal_p_sum += p;
            d->cal_p_sq += (double)p * p;
            d->cal_score_n++;
        }
        r.calibration_progress = (float)d->cal_seen / (float)d->cal_total;
        if (d->cal_seen >= d->cal_total) {
            finish_calibration(d);
            r.changed = true;
        }
        r.state = d->state;
        return r;
    }
    if (!d->calibrated) {
        r.state = d->state;
        return r;
    }

    r.motion_threshold = d->cal.motion_threshold;
    r.presence_threshold = d->cal.presence_threshold;
    if ((d->packets % cfg->eval_every) != 0 || d->win_len < cfg->motion_window) {
        r.state = d->state;
        r.motion_score = d->last_motion;
        r.presence_score = d->last_presence;
        return r;
    }

    /* 5. Decisión con histéresis y tiempo de retención. */
    r.evaluated = true;
    float m = window_variance(d);
    float p = profile_distance(d);
    d->last_motion = r.motion_score = m;
    d->last_presence = r.presence_score = p;
    d->motion_on = hysteresis(d->motion_on, m > d->cal.motion_threshold, &d->above_m, &d->below_m, cfg->on_count, cfg->off_count);
    d->presence_on = hysteresis(d->presence_on, p > d->cal.presence_threshold, &d->above_p, &d->below_p, cfg->on_count, cfg->off_count);
    if (d->motion_on || d->presence_on) d->last_detect_ms = t_ms ? t_ms : 1;

    csip_state_t next;
    if (d->motion_on) next = CSIP_STATE_MOTION;
    else if (d->presence_on) next = CSIP_STATE_PRESENCE;
    else if (d->last_detect_ms && (uint32_t)(t_ms - d->last_detect_ms) < cfg->hold_ms) next = CSIP_STATE_PRESENCE;
    else next = CSIP_STATE_EMPTY;

    /* 6. Deriva lenta del entorno: solo con la sala vacía y sin detección reciente. */
    if (next == CSIP_STATE_EMPTY && cfg->baseline_adapt > 0) {
        for (uint8_t i = 0; i < d->n_sel; i++) {
            uint8_t k = d->sel[i];
            d->cal.baseline[k] += cfg->baseline_adapt * cfg->eval_every * (d->ema[k] - d->cal.baseline[k]);
        }
    }

    r.changed = next != d->state;
    d->state = next;
    r.state = next;
    return r;
}
