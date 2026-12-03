/**
 * Varios enlaces Wi-Fi en la sala y tomografía de radio (RTI).
 *
 * Cada enlace (router → ESP32, o ESP32 ↔ ESP32 si forman malla) mide su CSI con el modelo de
 * csi.ts y calcula lo mismo que el detector del firmware:
 *   - perfil normalizado (amplitudes / su media) con media móvil, comparado con el de la sala
 *     vacía → desviación d (cuánto ha cambiado el canal);
 *   - turbulencia (σ/μ entre subportadoras) → su varianza en 1 s indica movimiento.
 * La calibración con la sala vacía da la media y la desviación del ruido de d, y con ellas la
 * puntuación z = (d − μ) / σ de cada enlace.
 *
 * Tomografía (modelo de elipses de Wilson y Patwari, 2010): una persona altera sobre todo los
 * enlaces cuya elipse delgada (d_tx + d_rx < L + λ_e) la contiene. La imagen de la sala es
 *   x(p) = Σ_l w_l(p) · max(0, z_l),   w_l(p) = 1/√L_l  si p está dentro de la elipse del enlace l
 * y la posición estimada es su máximo. Con un solo enlace no hay posición (solo «hay alguien»);
 * cuantos más enlaces se crucen, mejor se acota.
 */
import { amplitudes, channelFreqHz, csiFrameBetween, dist, noiseSource, ROOM, ROUTER_POS, type Person, type Pt } from './csi';
import { rssiAt } from './wifi';

/** Posiciones de los ESP32 en la sala según cuántos haya (1 a 4). */
export const NODE_POS: Pt[] = [
  { x: 5.4, y: 2.0 },
  { x: 2.7, y: 3.75 },
  { x: 4.3, y: 0.25 },
  { x: 5.75, y: 3.7 },
];
export const MAX_NODES = NODE_POS.length;
export const RATE_HZ = 20;
const CHANNEL = 6;
const ELLIPSE_EXCESS = 0.3; // m (λ_e del modelo de elipses)
const SEL = [...Array(64).keys()].filter((k) => (k >= 2 && k <= 26) || (k >= 38 && k <= 63));

export interface LinkDef {
  id: string;
  label: string;
  tx: Pt;
  rx: Pt;
  len: number;
  rssi: number;
}

/** Enlaces: router → cada ESP32 y, con malla, también entre cada par de ESP32. */
export function buildLinks(nodes: number, mesh: boolean): LinkDef[] {
  const n = Math.max(1, Math.min(MAX_NODES, nodes));
  const pts: [string, Pt][] = [['R', ROUTER_POS], ...NODE_POS.slice(0, n).map((p, i) => [`E${i + 1}`, p] as [string, Pt])];
  const out: LinkDef[] = [];
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 1; j < pts.length; j++) {
      if (i > 0 && !mesh) continue;
      const [a, pa] = pts[i], [b, pb] = pts[j];
      const len = dist(pa, pb);
      out.push({ id: `${a}-${b}`, label: `${a === 'R' ? 'Router' : a} → ${b}`, tx: pa, rx: pb, len, rssi: rssiAt(len, 20, 0) });
    }
  return out;
}

export interface LinkSample {
  amp: Float64Array;
  /** Perfil normalizado actual (media móvil) y el de referencia. */
  profile: Float64Array;
  base: Float64Array;
  deviation: number;
  z: number;
  turbulence: number;
  /** Varianza de la turbulencia en 1 s. */
  motion: number;
  motionThreshold: number;
}

/** Medidor de un enlace: calibra con la sala vacía y luego procesa un paquete por paso. */
export class LinkMeter {
  readonly base = new Float64Array(64);
  readonly profile = new Float64Array(64);
  private rng;
  private mu = 0;
  private sigma = 1;
  private turb: number[] = [];
  private motionThr = 1e-6;
  private alpha: number;

  constructor(readonly link: LinkDef, seed: number, emaSeconds = 0.5) {
    this.rng = noiseSource(seed);
    this.alpha = 1 / (emaSeconds * RATE_HZ);
  }

  private frame(person: Person, t: number) {
    return amplitudes(csiFrameBetween(this.link.tx, this.link.rx, CHANNEL, this.link.rssi, person, t, this.rng));
  }

  private normalized(a: Float64Array) {
    const m = SEL.reduce((s, k) => s + a[k], 0) / SEL.length || 1;
    const p = new Float64Array(64);
    for (const k of SEL) p[k] = a[k] / m;
    return p;
  }

  private dev() {
    let d = 0, b = 0;
    for (const k of SEL) {
      d += Math.abs(this.profile[k] - this.base[k]);
      b += this.base[k];
    }
    return d / b;
  }

  private static turbulence(a: Float64Array) {
    const v = SEL.map((k) => a[k]);
    const m = v.reduce((s, x) => s + x, 0) / v.length;
    return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length) / (m || 1);
  }

  private static variance(v: number[]) {
    if (v.length < 2) return 0;
    const m = v.reduce((s, x) => s + x, 0) / v.length;
    return v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1);
  }

  /** Calibración con la sala vacía: 5 s de perfil de referencia y 10 s de estadística del ruido. */
  calibrate() {
    const empty: Person = { mode: 'none', x: 0, y: 0 };
    const n = 5 * RATE_HZ;
    for (let i = 0; i < n; i++) {
      const p = this.normalized(this.frame(empty, i / RATE_HZ));
      for (const k of SEL) this.base[k] += p[k] / n;
    }
    this.profile.set(this.base);
    const devs: number[] = [], motions: number[] = [];
    for (let i = 0; i < 10 * RATE_HZ; i++) {
      const s = this.step(empty, 5 + i / RATE_HZ);
      if (i > RATE_HZ) {
        devs.push(s.deviation);
        motions.push(s.motion);
      }
    }
    const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
    this.mu = mean(devs);
    this.sigma = Math.sqrt(LinkMeter.variance(devs)) || 1e-4;
    this.motionThr = Math.max(1e-6, mean(motions) + 4 * Math.sqrt(LinkMeter.variance(motions)));
    this.turb = [];
  }

  /** Un paquete del enlace en el instante t (s). */
  step(person: Person, t: number): LinkSample {
    const amp = this.frame(person, t);
    const p = this.normalized(amp);
    for (const k of SEL) this.profile[k] += this.alpha * (p[k] - this.profile[k]);
    const turbulence = LinkMeter.turbulence(amp);
    this.turb.push(turbulence);
    if (this.turb.length > RATE_HZ) this.turb.shift();
    const deviation = this.dev();
    return {
      amp,
      profile: this.profile,
      base: this.base,
      deviation,
      z: (deviation - this.mu) / this.sigma,
      turbulence,
      motion: LinkMeter.variance(this.turb),
      motionThreshold: this.motionThr,
    };
  }
}

/** z a partir del cual un enlace se considera alterado (≈ umbral del detector con k = 5). */
export const Z_DETECT = 5;

/** Imagen tomográfica de la sala (nx × ny) a partir de la puntuación z de cada enlace. */
export function rtiImage(links: LinkDef[], z: number[], nx: number, ny: number) {
  const img = new Float32Array(nx * ny);
  let best = -1, bi = 0;
  for (let j = 0; j < ny; j++) {
    const y = ((j + 0.5) / ny) * ROOM.depth;
    for (let i = 0; i < nx; i++) {
      const x = ((i + 0.5) / nx) * ROOM.width;
      let v = 0;
      links.forEach((l, li) => {
        const zz = z[li];
        if (zz < Z_DETECT) return;
        const excess = dist(l.tx, { x, y }) + dist({ x, y }, l.rx) - l.len;
        if (excess < ELLIPSE_EXCESS) v += Math.log(zz / Z_DETECT + 1) / Math.sqrt(l.len);
      });
      img[j * nx + i] = v;
      if (v > best) {
        best = v;
        bi = j * nx + i;
      }
    }
  }
  const detected = best > 0;
  // Posición estimada: centroide de los píxeles por encima del 80 % del máximo (más estable que el máximo).
  let sx = 0, sy = 0, sw = 0;
  if (detected)
    for (let k = 0; k < img.length; k++)
      if (img[k] >= 0.8 * best) {
        sx += ((k % nx) + 0.5) * img[k];
        sy += (Math.floor(k / nx) + 0.5) * img[k];
        sw += img[k];
      }
  const estimate = detected ? { x: (sx / sw / nx) * ROOM.width, y: (sy / sw / ny) * ROOM.depth } : null;
  void bi;
  return { img, max: Math.max(best, 0), estimate };
}

export interface ConfigResult {
  nodes: number;
  mesh: boolean;
  links: number;
  /** Fracción del recorrido en que algún enlace detecta a la persona. */
  detection: number;
  /** Fracción del tiempo con la sala vacía en que algún enlace da falsa alarma. */
  falseAlarm: number;
  /** Error medio de posición (m) cuando se detecta; null si no hay posición posible (1 enlace). */
  error: number | null;
}

/**
 * Experimento: la persona recorre la sala (modo «recorrido») durante `seconds` y luego la sala
 * queda vacía; para cada configuración se mide cobertura de detección, falsas alarmas y error
 * de posición de la tomografía. Todo con el mismo modelo y la misma semilla de ruido.
 */
export function evaluateConfig(nodes: number, mesh: boolean, seconds = 40, seed = 7): ConfigResult {
  const links = buildLinks(nodes, mesh);
  const meters = links.map((l, i) => new LinkMeter(l, seed * 101 + i * 7919));
  meters.forEach((m) => m.calibrate());
  const walker: Person = { mode: 'roaming', x: 0, y: 0 };
  const empty: Person = { mode: 'none', x: 0, y: 0 };
  let det = 0, evals = 0, errSum = 0, errN = 0, fa = 0, faN = 0;
  const steps = seconds * RATE_HZ;
  for (let i = 0; i < steps; i++) {
    const t = 100 + i / RATE_HZ;
    const z = meters.map((m) => m.step(walker, t).z);
    if (i % (RATE_HZ / 2) !== 0 || i < RATE_HZ) continue; // 2 evaluaciones por segundo, tras 1 s
    evals++;
    if (z.some((v) => v >= Z_DETECT)) det++;
    if (links.length > 1) {
      const r = rtiImage(links, z, 60, 40);
      if (r.estimate) {
        const truth = personAtRoam(t);
        errSum += dist(r.estimate, truth);
        errN++;
      }
    }
  }
  for (let i = 0; i < 20 * RATE_HZ; i++) {
    const t = 200 + i / RATE_HZ;
    const z = meters.map((m) => m.step(empty, t).z);
    if (i % (RATE_HZ / 2) !== 0 || i < 3 * RATE_HZ) continue; // tras 3 s, cuando la media olvidó a la persona
    faN++;
    if (z.some((v) => v >= Z_DETECT)) fa++;
  }
  return {
    nodes,
    mesh,
    links: links.length,
    detection: det / evals,
    falseAlarm: faN ? fa / faN : 0,
    error: links.length > 1 && errN ? errSum / errN : null,
  };
}

import { personAt } from './csi';
const personAtRoam = (t: number) => personAt({ mode: 'roaming', x: 0, y: 0 }, t);

/** Frecuencia central del canal de los enlaces (para la vista del campo). */
export const LINK_FREQ = channelFreqHz(CHANNEL);
