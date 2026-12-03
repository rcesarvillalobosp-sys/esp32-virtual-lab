/**
 * Canal Wi-Fi en 3D y tomografía de radio por volumen (vóxeles).
 *
 * Extiende el modelo 2D de csi.ts a una sala de 6 × 4 × 2,6 m:
 *   - caminos: directo, 6 reflexiones de primer orden (4 paredes, suelo y techo, |Γ| = 0,4) y
 *     3 muebles; H(f_k) = Σ a_i · e^(−j·2π·f_k·L_i / c), igual que en 2D;
 *   - el cuerpo es un conjunto de puntos dispersores repartidos por su volumen (adulto, niño o
 *     perro), cada uno con su sección; el camino directo se atenúa si un punto del cuerpo cae en
 *     la primera zona de Fresnel (elipsoide) del enlace;
 *   - los ESP32 están a varias alturas (suelo, mesa, estantería alta) y se miden en malla.
 *
 * Cada enlace calcula la desviación de su perfil de CSI respecto a la sala vacía (como el detector
 * del firmware) y su puntuación z. La tomografía reparte esa z entre los vóxeles de su elipsoide
 * (modelo de elipses de Wilson y Patwari, en 3D). De la mancha resultante salen la posición en
 * planta y la altura aproximada del cuerpo, y con la altura se clasifica: adulto, niño o perro.
 *
 * Límites: no hay forma del cuerpo, solo una mancha. Con 20 MHz de ancho de banda y una antena
 * por ESP32 no se puede resolver más; ver docs/proyectos/presencia-wifi.md.
 */
import { amplitudes, C, channelFreqHz, noiseSource, SC_SPACING, toEsp32Buffer } from './csi';
import { rssiAt } from './wifi';

export const ROOM3 = { w: 6, d: 4, h: 2.6 } as const;
export type P3 = { x: number; y: number; z: number };
export const dist3 = (a: P3, b: P3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export const ROUTER3: P3 = { x: 1.0, y: 2.0, z: 1.0 };
/** ESP32 en la sala: alternan alturas baja (0,3 m) y alta (1,9 m) para cruzar enlaces en vertical. */
export const NODES3: P3[] = [
  { x: 5.7, y: 2.0, z: 0.3 },
  { x: 5.7, y: 2.0, z: 1.9 },
  { x: 3.0, y: 3.85, z: 0.3 },
  { x: 3.0, y: 0.15, z: 1.9 },
  { x: 3.0, y: 0.15, z: 0.3 },
  { x: 3.0, y: 3.85, z: 1.9 },
  { x: 0.3, y: 0.4, z: 0.3 },
  { x: 0.3, y: 3.6, z: 1.9 },
];
const FURN3: (P3 & { s: number })[] = [
  { x: 2.3, y: 0.5, z: 0.45, s: 0.5 },
  { x: 4.6, y: 3.4, z: 0.75, s: 0.6 },
  { x: 5.5, y: 1.1, z: 0.4, s: 0.4 },
];
const GAMMA = 0.4;
const CHANNEL = 6;
export const RATE3 = 10;

/* ───────────── Cuerpos ───────────── */

export type Species = 'adulto' | 'niño' | 'perro';
/**
 * Altura, velocidad al caminar y respiración en reposo (Hz). Valores típicos: adulto 12–20
 * respiraciones/min, niño de 6–8 años 18–25/min, perro mediano 15–30/min (los rangos reales de
 * niño y perro se solapan; aquí se usa un valor dentro de cada uno).
 */
export const SPECIES: Record<Species, { height: number; speed: number; label: string; breathHz: number }> = {
  adulto: { height: 1.75, speed: 1.0, label: 'Adulto (1,75 m)', breathHz: 0.25 },
  niño: { height: 1.15, speed: 0.9, label: 'Niño (1,15 m)', breathHz: 0.37 },
  perro: { height: 0.6, speed: 1.2, label: 'Perro mediano (0,6 m)', breathHz: 0.5 },
};

export interface Body {
  species: Species;
  /** Centro en planta y orientación (rad) */
  x: number;
  y: number;
  heading: number;
  /** false = quieto: no hay paso, solo respiración y un leve vaivén. */
  moving?: boolean;
}

export type Activity = 'camina' | 'quieto';
/** Sitios donde se queda quieto (planta y orientación). */
export const SPOTS = {
  centro: { x: 3.2, y: 2.0, heading: 0.4, label: 'Centro de la sala' },
  esp32: { x: 4.8, y: 2.3, heading: 2.6, label: 'Junto al ESP32 1' },
  rincon: { x: 1.1, y: 0.9, heading: 0.9, label: 'En un rincón' },
} as const;
export type Spot = keyof typeof SPOTS;
/** Segundos que el cuerpo camina por la sala antes de ir al sitio donde se queda quieto. */
export const WANDER = 8;
/** Segundos desde t0 hasta que llega al sitio y se queda quieto. */
export function arrivalTime(species: Species, spot: Spot, t0 = 0) {
  const a = bodyAt(species, t0 + WANDER);
  return WANDER + Math.hypot(SPOTS[spot].x - a.x, SPOTS[spot].y - a.y) / SPECIES[species].speed;
}

/** Puntos dispersores del cuerpo (posición y sección relativa). */
export function bodyPoints(b: Body, t: number): (P3 & { s: number; r: number })[] {
  const pts: (P3 & { s: number; r: number })[] = [];
  const moving = b.moving !== false;
  const gait = moving ? Math.sin(2 * Math.PI * 1.8 * t) : 0;
  const cx = Math.cos(b.heading),
    cy = Math.sin(b.heading);
  // Quieto: el tórax se mueve al respirar (persona 5 mm a 0,25 Hz; perro 4 mm a 0,5 Hz) y hay un
  // leve vaivén postural de 1 cm. Son estos milímetros lo único que «se mueve».
  const breath = moving ? 0 : (b.species === 'perro' ? 0.004 : 0.005) * Math.sin(2 * Math.PI * SPECIES[b.species].breathHz * t);
  const sway = moving ? 0 : 0.01 * Math.sin(2 * Math.PI * 0.07 * t + 1);
  if (b.species === 'perro') {
    // Tronco horizontal a 0,4 m, cabeza delante a 0,55 m y cuatro patas.
    for (const u of [-0.3, -0.1, 0.1, 0.3])
      pts.push({ x: b.x + u * cx - breath * cy + sway * cx, y: b.y + u * cy + breath * cx + sway * cy, z: 0.4 + breath, s: 0.22, r: 0.15 });
    pts.push({ x: b.x + 0.45 * cx, y: b.y + 0.45 * cy, z: 0.55, s: 0.12, r: 0.1 });
    for (const [u, side] of [
      [0.25, 1],
      [0.25, -1],
      [-0.25, 1],
      [-0.25, -1],
    ] as const) {
      const sw = 0.06 * gait * side;
      pts.push({ x: b.x + (u + sw) * cx - side * 0.1 * cy, y: b.y + (u + sw) * cy + side * 0.1 * cx, z: 0.15, s: 0.05, r: 0.04 });
    }
    return pts;
  }
  // Persona: cilindro vertical (tronco y piernas) con brazos que oscilan, y cabeza.
  const H = SPECIES[b.species].height;
  const scale = H / 1.75;
  const n = Math.max(4, Math.round(H / 0.25));
  for (let i = 0; i < n; i++) {
    const z = ((i + 0.5) / n) * (H - 0.2 * scale);
    const torso = z > 0.45 * H;
    const off = (torso ? breath : 0) + sway * (z / H);
    pts.push({ x: b.x + off * cx, y: b.y + off * cy, z, s: (torso ? 0.32 : 0.2) * scale, r: (torso ? 0.18 : 0.12) * scale });
  }
  pts.push({ x: b.x + sway * cx, y: b.y + sway * cy, z: H - 0.1 * scale, s: 0.12 * scale, r: 0.1 * scale });
  const ax = 0.2 * scale * gait;
  pts.push({ x: b.x + ax * Math.cos(b.heading), y: b.y + ax * Math.sin(b.heading), z: 0.6 * H, s: 0.08 * scale, r: 0.05 });
  return pts;
}

/**
 * Cuerpo en el instante t. Caminando: elipse por la sala a la velocidad de cada especie (el
 * perro, más ceñida). Quieto: en el sitio elegido, respirando.
 */
export function bodyAt(species: Species, t: number, activity: Activity = 'camina', spot: Spot = 'centro', t0 = 0): Body {
  if (activity === 'quieto') {
    // Desde t0: da una vuelta por la sala durante WANDER s, va en línea recta al sitio y se queda quieto.
    if (t - t0 < WANDER) return walkAt(species, t);
    const p = SPOTS[spot];
    const a = walkAt(species, t0 + WANDER);
    const L = Math.hypot(p.x - a.x, p.y - a.y);
    const u = (t - t0 - WANDER) * SPECIES[species].speed;
    if (u < L) {
      const f = u / L;
      return { species, x: a.x + f * (p.x - a.x), y: a.y + f * (p.y - a.y), heading: Math.atan2(p.y - a.y, p.x - a.x) };
    }
    return { species, x: p.x, y: p.y, heading: p.heading, moving: false };
  }
  return walkAt(species, t);
}

/** Caminando: elipse por la sala a la velocidad de cada especie. */
function walkAt(species: Species, t: number): Body {
  const e = species === 'perro' ? { cx: 3.3, cy: 2.0, rx: 1.7, ry: 1.1 } : { cx: 3.2, cy: 2.0, rx: 2.0, ry: 1.3 };
  const per = (2 * Math.PI * Math.sqrt((e.rx ** 2 + e.ry ** 2) / 2)) / SPECIES[species].speed;
  const a = (2 * Math.PI * t) / per;
  return { species, x: e.cx + e.rx * Math.cos(a), y: e.cy + e.ry * Math.sin(a), heading: Math.atan2(e.ry * Math.cos(a), -e.rx * Math.sin(a)) };
}

/* ───────────── Canal ───────────── */

function mirror(p: P3): P3[] {
  return [
    { x: -p.x, y: p.y, z: p.z },
    { x: 2 * ROOM3.w - p.x, y: p.y, z: p.z },
    { x: p.x, y: -p.y, z: p.z },
    { x: p.x, y: 2 * ROOM3.d - p.y, z: p.z },
    { x: p.x, y: p.y, z: -p.z },
    { x: p.x, y: p.y, z: 2 * ROOM3.h - p.z },
  ];
}

/** Distancia de p al segmento a–b y fracción a lo largo. */
function seg3(p: P3, a: P3, b: P3) {
  const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const l2 = d.x * d.x + d.y * d.y + d.z * d.z || 1e-9;
  const u = Math.min(1, Math.max(0, ((p.x - a.x) * d.x + (p.y - a.y) * d.y + (p.z - a.z) * d.z) / l2));
  return { h: Math.hypot(a.x + u * d.x - p.x, a.y + u * d.y - p.y, a.z + u * d.z - p.z), u };
}

/** Respuesta del canal tx → rx con un cuerpo (o sin él). */
export function channel3(tx: P3, rx: P3, body: Body | null, t: number): Map<number, [number, number]> {
  const fc = channelFreqHz(CHANNEL);
  const lambda = C / fc;
  const k = lambda / (4 * Math.PI);
  const L0 = dist3(tx, rx);
  const paths: { len: number; amp: number; ph: number }[] = [];
  let direct = k / L0;
  for (const im of mirror(tx)) {
    const L = dist3(im, rx);
    paths.push({ len: L, amp: (GAMMA * k) / L, ph: Math.PI });
  }
  for (const f of FURN3) {
    const d1 = dist3(tx, f),
      d2 = dist3(f, rx);
    paths.push({ len: d1 + d2, amp: (f.s * k * 0.6) / (d1 * d2), ph: 0.7 });
  }
  if (body) {
    let shadow = 1;
    for (const p of bodyPoints(body, t)) {
      const d1 = dist3(tx, p),
        d2 = dist3(p, rx);
      paths.push({ len: d1 + d2, amp: (p.s * k * 0.6) / Math.max(0.3, d1 * d2), ph: Math.PI / 3 });
      const { h, u } = seg3(p, tx, rx);
      const r1 = Math.sqrt(lambda * u * (1 - u) * L0);
      const inside = Math.max(0, h - p.r) / Math.max(0.05, r1);
      shadow *= 1 - 0.35 * Math.exp(-inside * inside);
    }
    direct *= Math.max(0.3, shadow);
  }
  paths.push({ len: L0, amp: direct, ph: 0 });
  const out = new Map<number, [number, number]>();
  for (let sc = -26; sc <= 26; sc++) {
    if (sc === 0) continue;
    const f = fc + sc * SC_SPACING;
    let re = 0,
      im = 0;
    for (const p of paths) {
      const ph = p.ph - (2 * Math.PI * f * p.len) / C;
      re += p.amp * Math.cos(ph);
      im += p.amp * Math.sin(ph);
    }
    out.set(sc, [re, im]);
  }
  return out;
}

/* ───────────── Enlaces y medidor ───────────── */

export interface Link3 {
  id: string;
  a: number; // índice de nodo (−1 = router)
  b: number;
  tx: P3;
  rx: P3;
  len: number;
  rssi: number;
}

/** Router y n ESP32, todos con todos (malla). */
export function links3(n: number): Link3[] {
  const pts: [number, P3][] = [[-1, ROUTER3], ...NODES3.slice(0, n).map((p, i) => [i, p] as [number, P3])];
  const out: Link3[] = [];
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 1; j < pts.length; j++) {
      const len = dist3(pts[i][1], pts[j][1]);
      const name = (q: number) => (q < 0 ? 'R' : `E${q + 1}`);
      out.push({ id: `${name(pts[i][0])}-${name(pts[j][0])}`, a: pts[i][0], b: pts[j][0], tx: pts[i][1], rx: pts[j][1], len, rssi: rssiAt(len, 20, 0) });
    }
  return out;
}

const SEL = [...Array(64).keys()].filter((k) => (k >= 2 && k <= 26) || (k >= 38 && k <= 63));

/** Medidor de un enlace 3D (perfil normalizado con media móvil de 0,5 s, z frente al ruido en vacío). */
export class Meter3 {
  private rng;
  private base = new Float64Array(64);
  private prof = new Float64Array(64);
  private mu = 0;
  private sigma = 1;
  private alpha = 1 / (0.5 * RATE3);
  private turb: number[] = [];
  /** Varianza de la turbulencia en 1 s y su umbral (media + 4σ en vacío): indica movimiento. */
  motion = 0;
  motionThreshold = 1e-6;
  /** Desviación del perfil de este paquete, sin media móvil (para ver la respiración). */
  raw = 0;
  /** RSSI del último paquete (dBm, entero como lo da el ESP32). */
  rssi = 0;
  private rssiRng;
  private rssiEmpty = 0;
  private rssiAvg = 0;
  private rssiN = 0;
  /** Desviación típica del RSSI medio (2 s) en vacío: el ruido de `drop`. */
  dropSigma = 0.5;

  constructor(
    readonly link: Link3,
    seed: number,
  ) {
    this.rng = noiseSource(seed);
    this.rssiRng = noiseSource(seed + 1);
  }

  /**
   * Atenuación (dB) del RSSI medio de los últimos ≈ 2 s frente al de la sala vacía. Un cuerpo que
   * corta el trayecto directo lo atenúa (sombra); lejos del enlace, el RSSI sube o baja poco.
   * Es la medida de la tomografía por sombra (Wilson y Patwari, 2010), la que localiza a alguien
   * quieto. Solo cuenta la bajada.
   */
  get drop() {
    return this.rssiEmpty - this.rssiAvg;
  }

  private norm(body: Body | null, t: number) {
    const h = channel3(this.link.tx, this.link.rx, body, t);
    // RSSI: potencia recibida en dBm (ruido de 1 dB y paso de 1 dB, como el ESP32). La CSI llega
    // normalizada por la ganancia automática y no conserva la potencia; el RSSI sí.
    let pw = 0;
    for (const [re, im] of h.values()) pw += re * re + im * im;
    const free = (C / channelFreqHz(CHANNEL) / (4 * Math.PI * this.link.len)) ** 2;
    this.rssi = Math.round(this.link.rssi + 10 * Math.log10(pw / h.size / free) + this.rssiRng.gauss());
    this.rssiAvg = this.rssiN === 0 ? this.rssi : this.rssiAvg + (this.rssi - this.rssiAvg) / Math.min(this.rssiN + 1, 2 * RATE3);
    this.rssiN++;
    const a = amplitudes(toEsp32Buffer(h, this.link.rssi, this.rng));
    const m = SEL.reduce((s, k) => s + a[k], 0) / SEL.length || 1;
    const p = new Float64Array(64);
    for (const k of SEL) p[k] = a[k] / m;
    return p;
  }

  calibrate() {
    const n = 4 * RATE3;
    let rs = 0;
    for (let i = 0; i < n; i++) {
      const p = this.norm(null, i / RATE3);
      for (const k of SEL) this.base[k] += p[k] / n;
      rs += this.rssi / n;
    }
    this.rssiEmpty = rs;
    this.prof.set(this.base);
    const d: number[] = [];
    for (let i = 0; i < 8 * RATE3; i++) {
      const z = this.step(null, 4 + i / RATE3);
      if (i > RATE3) d.push(z);
    }
    const m = d.reduce((s, x) => s + x, 0) / d.length;
    this.mu = m;
    this.sigma = Math.sqrt(d.reduce((s, x) => s + (x - m) ** 2, 0) / (d.length - 1)) || 1e-4;
    const mv: number[] = [];
    const dr: number[] = [];
    for (let i = 0; i < 6 * RATE3; i++) {
      this.step(null, 12 + i / RATE3);
      if (i >= RATE3) mv.push(this.motion);
      if (i >= 2 * RATE3) dr.push(this.drop);
    }
    const dm = dr.reduce((s, x) => s + x, 0) / dr.length;
    this.dropSigma = Math.max(0.1, Math.sqrt(dr.reduce((s, x) => s + (x - dm) ** 2, 0) / (dr.length - 1)));
    const mm = mv.reduce((s, x) => s + x, 0) / mv.length;
    this.motionThreshold = Math.max(1e-7, mm + 4 * Math.sqrt(mv.reduce((s, x) => s + (x - mm) ** 2, 0) / (mv.length - 1)));
  }

  get moving() {
    return this.motion > this.motionThreshold;
  }

  /** Procesa un paquete y devuelve la desviación del perfil (durante la calibración) o z. */
  step(body: Body | null, t: number): number {
    const p = this.norm(body, t);
    let dv = 0,
      b = 0;
    for (const k of SEL) {
      this.prof[k] += this.alpha * (p[k] - this.prof[k]);
      dv += Math.abs(this.prof[k] - this.base[k]);
      b += this.base[k];
    }
    const dev = dv / b;
    let rw = 0;
    for (const k of SEL) rw += Math.abs(p[k] - this.base[k]);
    this.raw = rw / b;
    // Turbulencia (σ/μ entre subportadoras; el perfil ya está normalizado, μ = 1) y su varianza en 1 s.
    let sq = 0;
    for (const k of SEL) sq += (p[k] - 1) ** 2;
    this.turb.push(Math.sqrt(sq / SEL.length));
    if (this.turb.length > RATE3) this.turb.shift();
    if (this.turb.length > 1) {
      const tm = this.turb.reduce((s, x) => s + x, 0) / this.turb.length;
      this.motion = this.turb.reduce((s, x) => s + (x - tm) ** 2, 0) / (this.turb.length - 1);
    }
    return this.sigma === 1 && this.mu === 0 ? dev : (dev - this.mu) / this.sigma;
  }
}

/* ───────────── Tomografía por vóxeles ───────────── */

export const VOX = { nx: 30, ny: 20, nz: 13, size: 0.2 } as const;
export const Z3_DETECT = 5;
const EXCESS = 0.3;

/** Peso de cada vóxel para cada enlace (precalculado: depende solo de la geometría). */
export function voxelWeights(links: Link3[]) {
  const n = VOX.nx * VOX.ny * VOX.nz;
  return links.map((l) => {
    const idx: number[] = [];
    for (let k = 0; k < VOX.nz; k++)
      for (let j = 0; j < VOX.ny; j++)
        for (let i = 0; i < VOX.nx; i++) {
          const v = { x: (i + 0.5) * VOX.size, y: (j + 0.5) * VOX.size, z: (k + 0.5) * VOX.size };
          if (dist3(l.tx, v) + dist3(v, l.rx) - l.len < EXCESS) idx.push((k * VOX.ny + j) * VOX.nx + i);
        }
    void n;
    return { idx: Int32Array.from(idx), w: 1 / Math.sqrt(l.len) };
  });
}

export interface Estimate3 {
  img: Float32Array;
  max: number;
  /** Posición en planta y altura de la mancha; null si nada supera el umbral. */
  pos: { x: number; y: number } | null;
  height: number | null;
  species: Guess | null;
}

/**
 * Lo que los datos permiten afirmar: adulto, niño o perro, o solo «pequeño» (niño o perro sin
 * distinguir) cuando no hay pruebas para más.
 */
export type Guess = Species | 'pequeño';

/**
 * Referencia para la alteración: la mediana de z de todos los enlaces (al menos el umbral). Un
 * cuerpo quieto cambia el canal estático de casi todos los enlaces y da z muy altas incluso lejos;
 * comparar con la mediana deja destacar a los enlaces más cercanos a él.
 */
export function zReference(z: number[]) {
  const s = [...z].sort((a, b) => a - b);
  return Math.max(Z3_DETECT, s[Math.floor(s.length / 2)] ?? Z3_DETECT);
}
/** Alteración de un enlace para la tomografía: 0 hasta la referencia y luego logarítmica en z (sin techo). */
const strength = (z: number, ref: number) => Math.log(Math.max(z, ref) / ref);
/**
 * Alteración de un enlace para el cociente de altura: logarítmica y saturada en 0…1 (con la que
 * se calibró ratioToHeight con el cuerpo caminando).
 */
const strengthRatio = (z: number) => Math.min(1, Math.max(0, Math.log(Math.max(z, 1) / Z3_DETECT + 1) / Math.log(7)));

/**
 * Imagen 3D y estimación (posición, altura, clase).
 *
 * Cada vóxel toma la alteración MEDIA de los enlaces cuyo elipsoide lo contiene (retroproyección
 * normalizada): un vóxel atravesado solo por enlaces en calma queda frío aunque lo crucen muchos.
 * Así la altura sale de qué enlaces se alteran (bajos, altos o ambos) y no de cuántos pasan.
 */
export function tomography3(weights: ReturnType<typeof voxelWeights>, z: number[]): Estimate3 {
  const zr = zReference(z);
  return backproject(
    weights,
    z.map((v) => strength(v, zr)),
    z.some((v) => v >= Z3_DETECT),
  );
}

/** Atenuación mínima (en desviaciones típicas del ruido en vacío) para que un enlace cuente en la sombra. */
export const SHADOW_SIGMAS = 4;
/** Atenuación útil de un enlace (dB por encima de 4σ de ruido; 0 si no llega). */
export const shadowStrength = (drop: number, sigma: number) => Math.max(0, drop - SHADOW_SIGMAS * sigma);

/**
 * Tomografía por sombra: la misma retroproyección, pero con la atenuación del RSSI de cada enlace
 * en lugar de su alteración de CSI. Localiza un cuerpo quieto: solo se atenúan de verdad los
 * enlaces cuyo trayecto directo corta.
 */
export function shadowTomography(weights: ReturnType<typeof voxelWeights>, drops: number[], sigmas: number[]): Estimate3 {
  const s = drops.map((d, i) => shadowStrength(d, sigmas[i]));
  return backproject(
    weights,
    s,
    s.some((v) => v > 0),
  );
}

/** Rejilla del mapa de sombra en planta (la misma que los vóxeles). */
export const SHADOW_GRID = { nx: VOX.nx, ny: VOX.ny, size: VOX.size } as const;
/** Anchura (m) de la franja de cada enlace en el mapa de sombra. */
const SHADOW_WIDTH = 0.6;
/** Puntuación mínima del mapa de sombra para fiarse de él (por debajo, se mantiene la posición). */
export const SHADOW_MIN_SCORE = 0.8;

/**
 * Mapa de sombra en planta: para cada punto, la atenuación de los enlaces que pasan cerca de él
 * (franja gaussiana de 0,6 m), dividida por cuántos pasan cerca (+0,5, para no premiar un punto
 * por el que pasa un solo enlace). El máximo es la posición; su valor, la puntuación: cuántos dB
 * de sombra explican ese punto.
 */
export function shadowMap(links: Link3[], strengths: number[]) {
  const { nx, ny, size } = SHADOW_GRID;
  const map = new Float32Array(nx * ny);
  let best = 0,
    bi = -1;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const x = (i + 0.5) * size,
        y = (j + 0.5) * size;
      let a = 0,
        k = 0;
      links.forEach((l, li) => {
        const K = Math.exp(-((nearestOnLink(l, x, y).d / SHADOW_WIDTH) ** 2));
        a += strengths[li] * K;
        k += K;
      });
      const v = a / (k + 0.5);
      map[j * nx + i] = v;
      if (v > best) {
        best = v;
        bi = j * nx + i;
      }
    }
  const pos = bi < 0 ? null : { x: ((bi % nx) + 0.5) * size, y: (Math.floor(bi / nx) + 0.5) * size };
  return { map, score: best, pos, links: strengths.filter((v) => v > 0).length };
}

/** Retroproyección normalizada de la alteración de cada enlace y posición en planta de la mancha. */
function backproject(weights: ReturnType<typeof voxelWeights>, st: number[], any: boolean): Estimate3 {
  const n = VOX.nx * VOX.ny * VOX.nz;
  const sum = new Float32Array(n),
    cov = new Float32Array(n);
  weights.forEach((wl, li) => {
    const s = st[li];
    for (let q = 0; q < wl.idx.length; q++) {
      sum[wl.idx[q]] += wl.w * s;
      cov[wl.idx[q]] += wl.w;
    }
  });
  const img = new Float32Array(n);
  let max = 0;
  for (let q = 0; q < n; q++) {
    img[q] = cov[q] > 0 ? sum[q] / cov[q] : 0;
    max = Math.max(max, img[q]);
  }
  if (!any || max <= 0) return { img, max: 0, pos: null, height: null, species: null };
  // Planta: media por columna; centroide de las columnas por encima del 85 % del máximo.
  const plan = new Float32Array(VOX.nx * VOX.ny);
  for (let k = 0; k < VOX.nz; k++) for (let c = 0; c < plan.length; c++) plan[c] += img[k * plan.length + c] / VOX.nz;
  let pm = 0;
  for (const v of plan) pm = Math.max(pm, v);
  let sx = 0,
    sy = 0,
    sw = 0;
  plan.forEach((v, c) => {
    if (v < 0.85 * pm) return;
    sx += ((c % VOX.nx) + 0.5) * VOX.size * v;
    sy += (Math.floor(c / VOX.nx) + 0.5) * VOX.size * v;
    sw += v;
  });
  const pos = { x: sx / sw, y: sy / sw };
  return { img, max, pos, height: null, species: null };
}

/* ───────────── Altura: enlaces bajos frente a altos ───────────── */

/** Punto del enlace más cercano en planta a (x, y): distancia horizontal y altura del enlace allí. */
function nearestOnLink(l: Link3, x: number, y: number) {
  const dx = l.rx.x - l.tx.x,
    dy = l.rx.y - l.tx.y;
  const u = Math.min(1, Math.max(0, ((x - l.tx.x) * dx + (y - l.tx.y) * dy) / (dx * dx + dy * dy || 1e-9)));
  return { d: Math.hypot(l.tx.x + u * dx - x, l.tx.y + u * dy - y), z: l.tx.z + u * (l.rx.z - l.tx.z) };
}

/**
 * Cociente alto/bajo: alteración media de los enlaces que pasan por encima de 1,3 m cerca de la
 * persona, dividida por la de los que pasan por debajo de 0,8 m. Un cuerpo alto altera los dos
 * por igual (≈ 1); uno bajo, sobre todo los bajos (< 0,5). null si no hay enlaces de ambos tipos.
 */
export function heightRatio(links: Link3[], z: number[], pos: { x: number; y: number }) {
  let hi = 0,
    hw = 0,
    lo = 0,
    lw = 0;
  links.forEach((l, i) => {
    const q = nearestOnLink(l, pos.x, pos.y);
    const w = Math.exp(-((q.d / 0.8) ** 2));
    const st = strengthRatio(z[i]);
    if (q.z < 0.8) {
      lo += w * st;
      lw += w;
    } else if (q.z > 1.3) {
      hi += w * st;
      hw += w;
    }
  });
  if (lw < 0.05 || hw < 0.05 || lo / lw < 0.02) return null;
  return hi / hw / (lo / lw);
}

/**
 * Del cociente a la altura: tramos lineales entre los cocientes medianos que da el modelo con
 * 8 ESP32 para un perro (0,34 → 0,6 m), un niño (0,45 → 1,15 m) y un adulto (0,88 → 1,75 m).
 * Es una calibración con recorridos simulados, igual que en una casa habría que calibrar con
 * ejemplos reales. Clase: adulto si r ≥ 0,65; niño si r ≥ 0,40; perro por debajo.
 */
export function ratioToHeight(r: number) {
  const pts: [number, number][] = [
    [0.2, 0.45],
    [0.34, 0.6],
    [0.45, 1.15],
    [0.88, 1.75],
    [1.3, 1.9],
  ];
  if (r <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++)
    if (r <= pts[i][0]) return pts[i - 1][1] + ((r - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0])) * (pts[i][1] - pts[i - 1][1]);
  return pts[pts.length - 1][1];
}
/** Franjas de altura de la «silueta de datos» (m). */
export const PROFILE_BANDS: [number, number][] = [
  [0, 0.5],
  [0.5, 1.0],
  [1.0, 1.5],
  [1.5, 2.0],
];

/**
 * Perfil de alteración por alturas en una posición: para cada franja, la alteración media de los
 * enlaces que pasan cerca en planta (peso gaussiano de 0,6 m) a esa altura. Es lo que se dibuja
 * como columna en la cámara 2. `strengths` va de 0 a 1 por enlace.
 */
export function heightProfile(links: Link3[], strengths: number[], pos: { x: number; y: number }) {
  const sum = PROFILE_BANDS.map(() => 0),
    w = PROFILE_BANDS.map(() => 0);
  links.forEach((l, i) => {
    const q = nearestOnLink(l, pos.x, pos.y);
    const k = PROFILE_BANDS.findIndex(([a, b]) => q.z >= a && q.z < b);
    if (k < 0) return;
    const g = Math.exp(-((q.d / 0.6) ** 2));
    sum[k] += g * strengths[i];
    w[k] += g;
  });
  return sum.map((v, k) => (w[k] > 0.05 ? v / w[k] : null));
}

/** Adulto si el cociente alto/bajo es ≥ 0,65; si no, «pequeño». */
export const ratioToSize = (r: number): 'adulto' | 'pequeño' => (r >= 0.65 ? 'adulto' : 'pequeño');

/* ───────────── Respiración ───────────── */

/**
 * Ritmo respiratorio a partir de la desviación instantánea del perfil de cada enlace (sin media
 * móvil), con el cuerpo quieto. Se quita la tendencia lenta (media móvil de 4 s: el vaivén
 * postural), se aplica una ventana de Hann y se calcula la potencia entre 0,15 y 0,8 Hz
 * (9–48 respiraciones/min). Se suman los espectros normalizados de los 6 enlaces en los que más
 * con el pico más destacado y se toma el máximo local más alto. Devuelve null si no destaca (pico < 3 veces la media).
 */
export function breathingRate(series: number[][], fs = RATE3): { hz: number; prominence: number } | null {
  const n = series[0]?.length ?? 0;
  if (n < 12 * fs) return null;
  const half = Math.round(2 * fs);
  const freqs: number[] = [];
  for (let f = 0.15; f <= 0.8 + 1e-9; f += 0.01) freqs.push(f);
  const specs = series.map((x) => {
    const y = x.map((_, i) => {
      let s = 0,
        c = 0;
      for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j++) {
        s += x[j];
        c++;
      }
      return x[i] - s / c;
    });
    return freqs.map((f) => {
      let re = 0,
        im = 0;
      for (let k = 0; k < n; k++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / (n - 1));
        re += w * y[k] * Math.cos((2 * Math.PI * f * k) / fs);
        im -= w * y[k] * Math.sin((2 * Math.PI * f * k) / fs);
      }
      return re * re + im * im;
    });
  });
  const power = specs.map((sp) => sp.reduce((a, b) => a + b, 0) || 1e-30);
  // Enlaces donde un pico destaca más sobre su propia media (no los de más potencia: cerca de un
  // ESP32, los más potentes los domina el vaivén lento).
  const peakiness = specs.map((sp, i) => (Math.max(...sp) / power[i]) * sp.length);
  const top = peakiness
    .map((p, i) => [p, i] as const)
    .sort((a, b) => b[0] - a[0])
    .slice(0, 6)
    .map(([, i]) => i);
  const sum = freqs.map((_, j) => top.reduce((a, i) => a + specs[i][j] / power[i], 0));
  let best = -1;
  for (let j = 1; j < sum.length - 1; j++) if (sum[j] >= sum[j - 1] && sum[j] >= sum[j + 1] && (best < 0 || sum[j] > sum[best])) best = j;
  if (best < 0) return null;
  const mean = sum.reduce((a, b) => a + b, 0) / sum.length;
  const prominence = sum[best] / mean;
  return prominence >= 3 ? { hz: freqs[best], prominence } : null;
}

/**
 * Niño o perro según la respiración, con el cuerpo quieto y ya visto como «pequeño»: ≥ 0,43 Hz
 * (≥ 26/min) perro; por debajo, niño. En la realidad los rangos se solapan (perro en reposo
 * 15–30/min, niño de 6–8 años 18–25/min): es una pista, no una prueba.
 */
export const breathToSmall = (hz: number): 'niño' | 'perro' => (hz >= 0.43 ? 'perro' : 'niño');

/** Mínimo de evaluaciones con movimiento claro antes de dar altura y clase (3 s). */
const MIN_RATIOS = 6;
/** Segundos de serie (quieto) que se guardan para la respiración. */
const BREATH_WINDOW = 25;

export interface Estimate3Live extends Estimate3 {
  ratio: number | null;
  moving: boolean | null;
  held: boolean;
  /** Respiración estimada (Hz) con el cuerpo quieto, o null. */
  breathHz: number | null;
  /** Segundos acumulados quieto (para la respiración). */
  stillSeconds: number;
  /** De dónde sale la clase: altura (cociente) o respiración. */
  basis: 'altura' | 'respiración' | null;
  /** De dónde sale la posición: tomografía de CSI (en movimiento), sombra del RSSI o la última medida. */
  locate: 'tomografía' | 'sombra' | 'mantenida' | null;
  /**
   * Nube de probabilidad de la posición en planta (rejilla de 0,2 m, suma 1): lo que se dibuja en
   * el suelo. La posición es su media y `spread`, su dispersión.
   */
  cloud: Float32Array | null;
  spread: number | null;
  /** Silueta de datos: alteración (0…1) de los enlaces cercanos por franjas de altura (null: ninguno pasa). */
  profile: (number | null)[] | null;
  /** Mapa de sombra (quieto), con su puntuación y cuántos enlaces se atenúan. */
  shadow: ReturnType<typeof shadowMap> | null;
  /** Las pruebas detrás de cada respuesta, para enseñarlas. */
  evidence: {
    /** Enlaces con z ≥ 5 (alterados) y total. */
    altered: number;
    total: number;
    /** Fracción de los alterados con turbulencia por encima de su umbral. */
    movingFrac: number | null;
    /** Prominencia del pico de respiración (veces la media). */
    breathProminence: number | null;
  };
}

/* ───────────── Nube de probabilidad en planta (filtro de Bayes en rejilla) ───────────── */

const CN = SHADOW_GRID.nx * SHADOW_GRID.ny;
/** Desenfoque gaussiano separable de la nube: el cuerpo puede haberse movido desde la última evaluación. */
function blurCloud(p: Float32Array, sig: number) {
  const { nx, ny, size } = SHADOW_GRID;
  const r = Math.max(1, Math.ceil((2 * sig) / size));
  const k: number[] = [];
  for (let d = -r; d <= r; d++) k.push(Math.exp(-((d * size) ** 2) / (2 * sig * sig)));
  const t = new Float32Array(CN),
    o = new Float32Array(CN);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      let a = 0,
        w = 0;
      for (let d = -r; d <= r; d++) {
        const ii = i + d;
        if (ii < 0 || ii >= nx) continue;
        a += p[j * nx + ii] * k[d + r];
        w += k[d + r];
      }
      t[j * nx + i] = a / w;
    }
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      let a = 0,
        w = 0;
      for (let d = -r; d <= r; d++) {
        const jj = j + d;
        if (jj < 0 || jj >= ny) continue;
        a += t[jj * nx + i] * k[d + r];
        w += k[d + r];
      }
      o[j * nx + i] = a / w;
    }
  return o;
}

/** Media de la nube y su dispersión (raíz del error cuadrático esperado, m). */
export function cloudStats(p: Float32Array) {
  const { nx, size } = SHADOW_GRID;
  let x = 0,
    y = 0,
    w = 0;
  p.forEach((v, c) => {
    x += v * ((c % nx) + 0.5) * size;
    y += v * (Math.floor(c / nx) + 0.5) * size;
    w += v;
  });
  x /= w;
  y /= w;
  let s2 = 0;
  p.forEach((v, c) => (s2 += v * ((((c % nx) + 0.5) * size - x) ** 2 + ((Math.floor(c / nx) + 0.5) * size - y) ** 2)));
  return { x, y, spread: Math.sqrt(s2 / w) };
}

/** Planta de la tomografía: media de cada columna de vóxeles. */
function planOf(img: Float32Array) {
  const plan = new Float32Array(CN);
  for (let k = 0; k < VOX.nz; k++) for (let c = 0; c < CN; c++) plan[c] += img[k * CN + c] / VOX.nz;
  return plan;
}

/**
 * Parámetros de la nube: `beta`, nitidez de la verosimilitud (el máximo del mapa es e^beta veces
 * más probable que un punto sin alteración); `sigmaMoving`/`sigmaStill`, cuánto puede haberse
 * movido el cuerpo entre dos evaluaciones (0,5 s), incluido el error de la medida.
 *
 * Calibrados para que la nube no prometa más de lo que sabe: con 8 ESP32 el cuerpo real cae dentro
 * del anillo (radio = dispersión) ≈ 68 % del tiempo caminando y ≈ 67 % quieto, lo esperable para
 * una incertidumbre honesta de 1σ en 2D. Con beta = 12 la nube era más estrecha, pero solo
 * acertaba el 17–31 %.
 */
export const CLOUD = { beta: 4, sigmaMoving: 0.9, sigmaStill: 0.7 };

/** Estimador con memoria: tomografía, movimiento, altura acumulada y respiración. */
export class Estimator3 {
  readonly weights;
  private ratios: number[] = [];
  private moves: boolean[] = [];
  private lastPos: { x: number; y: number } | null = null;
  private series: number[][];
  private stillSince = -1;
  private cloud: Float32Array | null = null;
  /** Silueta de datos acumulada con movimiento claro (media móvil), como el cociente de altura. */
  private walkProfile: (number | null)[] | null = null;

  constructor(
    readonly links: Link3[],
    private window = 30,
  ) {
    this.weights = voxelWeights(links);
    this.series = links.map(() => []);
  }

  /** Cada paquete: la desviación instantánea de cada enlace (Meter3.raw), para la respiración. */
  push(raw: number[]) {
    raw.forEach((v, i) => {
      const s = this.series[i];
      s.push(v);
      if (s.length > BREATH_WINDOW * RATE3) s.shift();
    });
  }

  /**
   * Una evaluación (2 por segundo) con la z de cada enlace y si cada enlace ve movimiento.
   *
   * - «Se mueve» si al menos la mitad de los enlaces alterados ve movimiento (quieto, solo la
   *   respiración: 10–30 %), por mayoría de las 3 últimas evaluaciones.
   * - En movimiento, la posición sale de la tomografía (suavizada) y se acumula el cociente
   *   alto/bajo de los últimos 15 s mientras sigue al mismo cuerpo.
   * - Quieto, un cuerpo cambia el canal estático de casi todos los enlaces y la tomografía apenas
   *   lo localiza: se mantiene la última posición medida mientras se movía, como un seguidor. Lo
   *   que sí se ve es que hay alguien, que no se mueve y, tras ≈ 12 s, su respiración.
   * - Clase: con menos de 3 s de cociente, ninguna. Adulto o «pequeño» por la altura; si es
   *   pequeño y está quieto con la respiración medida, niño o perro por la respiración.
   */
  update(z: number[], moving?: boolean[], drops?: { drop: number; sigma: number }[]): Estimate3Live {
    const e = tomography3(this.weights, z);
    const altered = z.filter((v) => v >= Z3_DETECT).length;
    const evidence: Estimate3Live['evidence'] = { altered, total: z.length, movingFrac: null, breathProminence: null };
    const none: Estimate3Live = {
      ...e,
      ratio: null,
      moving: null,
      held: false,
      breathHz: null,
      stillSeconds: 0,
      basis: null,
      locate: null,
      cloud: null,
      spread: null,
      profile: null,
      shadow: null,
      evidence,
    };
    if (!e.pos) {
      this.ratios = [];
      this.moves = [];
      this.lastPos = null;
      this.cloud = null;
      this.walkProfile = null;
      return none;
    }
    let isMoving: boolean | null = null;
    let clearlyMoving = true; // sin información de movimiento, se asume que camina
    if (moving) {
      const alt = z.map((v, i) => [v, i] as const).filter(([v]) => v >= Z3_DETECT);
      const frac = alt.length ? alt.filter(([, i]) => moving[i]).length / alt.length : 0;
      clearlyMoving = frac >= 0.5;
      evidence.movingFrac = frac;
      this.moves.push(clearlyMoving);
      if (this.moves.length > 3) this.moves.shift();
      isMoving = this.moves.filter(Boolean).length * 2 > this.moves.length;
    }
    // Serie de respiración: solo cuenta lo medido desde que está quieto.
    const len = this.series[0]?.length ?? 0;
    if (isMoving === false) {
      if (this.stillSince < 0) this.stillSince = len;
    } else {
      this.stillSince = -1;
    }
    if (isMoving !== false) for (const s of this.series) s.length = 0;
    const stillSeconds = isMoving === false ? (this.series[0]?.length ?? 0) / RATE3 : 0;

    // Quieto: la sombra del RSSI, si es clara (≥ 3 s quieto, para que la media de 2 s ya sea de él
    // quieto); si no, la última posición medida en movimiento.
    let shadow: ReturnType<typeof shadowMap> | null = null;
    if (isMoving === false && drops && stillSeconds >= 3)
      shadow = shadowMap(
        this.links,
        drops.map((d) => shadowStrength(d.drop, d.sigma)),
      );
    const useShadow = shadow != null && shadow.pos != null && shadow.score >= SHADOW_MIN_SCORE;
    const held = isMoving === false && this.lastPos != null && !useShadow;
    // Filtro de Bayes en rejilla: la nube anterior se desenfoca (el cuerpo pudo moverse) y se
    // multiplica por la verosimilitud del dato de ahora: la planta de la tomografía en movimiento,
    // el mapa de sombra quieto. Sin dato útil (quieto y sombra poco clara), la nube se mantiene.
    let like: Float32Array | null = null;
    let sigma = CLOUD.sigmaMoving;
    let locate: Estimate3Live['locate'] = 'tomografía';
    if (useShadow) {
      like = shadow!.map;
      sigma = CLOUD.sigmaStill;
      locate = 'sombra';
    } else if (held) {
      locate = 'mantenida';
    } else {
      like = planOf(e.img);
      // El cociente solo se acumula con movimiento claro en esta misma evaluación: al pararse, la
      // detección tarda ≈ 1,5 s y un cuerpo quieto da cocientes que no sirven para la altura.
      const r = clearlyMoving ? heightRatio(this.links, z, e.pos) : null;
      if (r != null) {
        this.ratios.push(r);
        if (this.ratios.length > this.window) this.ratios.shift();
      }
    }
    if (like) {
      let lm = 0;
      for (const v of like) lm = Math.max(lm, v);
      const prior = this.cloud ? blurCloud(this.cloud, sigma) : new Float32Array(CN).fill(1 / CN);
      let tot = 0;
      for (let c = 0; c < CN; c++) {
        prior[c] *= Math.exp(CLOUD.beta * (like[c] / (lm || 1) - 1));
        tot += prior[c];
      }
      for (let c = 0; c < CN; c++) prior[c] = prior[c] / tot + 1e-7;
      this.cloud = prior;
    }
    // Silueta de datos: la CSI de los enlaces cercanos con movimiento claro (media móvil), igual
    // que el cociente de altura. Quieto, la CSI estática se altera en casi todos los enlaces y la
    // sombra del RSSI es demasiado gruesa para dar una silueta: se conserva la de cuando caminaba.
    if (!useShadow && !held && clearlyMoving) {
      const now = heightProfile(this.links, z.map(strengthRatio), e.pos);
      this.walkProfile = now.map((v, k) => {
        const old = this.walkProfile?.[k];
        return v == null ? (old ?? null) : old == null ? v : old + 0.25 * (v - old);
      });
    }
    const profile = this.walkProfile;
    const st = cloudStats(this.cloud!);
    const pos = { x: st.x, y: st.y };
    if (!held) this.lastPos = pos;
    const out: Estimate3Live = {
      ...e,
      pos,
      height: null,
      species: null,
      ratio: null,
      moving: isMoving,
      held,
      breathHz: null,
      stillSeconds,
      basis: null,
      locate,
      cloud: this.cloud,
      spread: st.spread,
      // Con sombra, la atenuación del RSSI (saturada a 6 dB); si no, la alteración de la CSI.
      profile,
      shadow,
      evidence,
    };
    if (this.ratios.length < MIN_RATIOS) return out;
    const sorted = [...this.ratios].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];
    out.ratio = med;
    out.height = ratioToHeight(med);
    out.species = ratioToSize(med);
    out.basis = 'altura';
    if (isMoving === false && stillSeconds >= 12) {
      const b = breathingRate(this.series);
      if (b) {
        evidence.breathProminence = b.prominence;
        out.breathHz = b.hz;
        if (out.species === 'pequeño') {
          out.species = breathToSmall(b.hz);
          out.basis = 'respiración';
          out.height = out.species === 'perro' ? Math.min(out.height, 0.8) : Math.max(out.height, 0.9);
        }
      }
    }
    return out;
  }
}

/* ───────────── Experimento ───────────── */

export interface Result3 {
  nodes: number;
  links: number;
  species: Species;
  detection: number;
  posError: number | null;
  heightError: number | null;
  correct: number;
  /** Aciertos de «adulto» frente a «pequeño» (niño o perro). */
  adultVsSmall: number;
  activity: Activity;
  /** Aciertos de «se mueve» / «quieto». */
  motionCorrect: number;
}

/** El cuerpo recorre la sala `seconds` s; se mide detección, error de posición y de altura, y aciertos de clase. */
export function evaluate3(nodes: number, species: Species, seconds = 30, seed = 11, activity: Activity = 'camina', spot: Spot = 'centro'): Result3 {
  const links = links3(nodes);
  const meters = links.map((l, i) => new Meter3(l, seed * 131 + i * 7919));
  meters.forEach((m) => m.calibrate());
  const est = new Estimator3(links);
  let det = 0,
    n = 0,
    pe = 0,
    he = 0,
    ok = 0,
    ok2 = 0,
    en = 0,
    mok = 0;
  for (let i = 0; i < seconds * RATE3; i++) {
    const t = 50 + i / RATE3;
    const body = bodyAt(species, t, activity, spot, 50);
    const z = meters.map((m) => m.step(body, t));
    est.push(meters.map((m) => m.raw));
    if (i < RATE3 || i % (RATE3 / 2) !== 0) continue;
    const e = est.update(
      z,
      meters.map((m) => m.moving),
      meters.map((m) => ({ drop: m.drop, sigma: m.dropSigma })),
    );
    // Quieto: se evalúa desde 18 s después de llegar (la respiración necesita ≈ 12 s quieto).
    if (activity === 'quieto' && i / RATE3 < arrivalTime(species, spot, 50) + 18) continue;
    n++;
    if (!e.pos) continue;
    det++; // detectado: hay posición aunque la clase aún se esté midiendo
    if (e.height == null || e.species == null) continue;
    en++;
    pe += Math.hypot(e.pos.x - body.x, e.pos.y - body.y);
    he += Math.abs(e.height! - SPECIES[species].height);
    if (e.species === species) ok++;
    if ((e.species === 'adulto') === (species === 'adulto')) ok2++;
    if (e.moving === (activity === 'camina')) mok++;
  }
  return {
    nodes,
    links: links.length,
    species,
    detection: det / n,
    posError: en ? pe / en : null,
    heightError: en ? he / en : null,
    correct: en ? ok / en : 0,
    adultVsSmall: en ? ok2 / en : 0,
    activity,
    motionCorrect: en ? mok / en : 0,
  };
}
