/**
 * Modelo del canal Wi-Fi (CSI) entre un transmisor y un receptor, con una persona en la sala.
 *
 * Es un modelo físico de trazado de rayos 2D, no una grabación ni una señal inventada:
 *
 *   H(f_k) = Σ_i a_i · e^(−j·2π·f_k·L_i / c)            k = −26…26 (sin la k = 0)
 *
 * con L_i la longitud de cada camino y a_i su amplitud:
 *   - camino directo transmisor → receptor (1/L), atenuado si la persona está dentro de la
 *     primera zona de Fresnel del enlace;
 *   - una reflexión en cada una de las 4 paredes (método de las imágenes, |Γ| = 0,4, fase π);
 *   - 3 muebles fijos que dispersan (a ∝ σ / (d1·d2));
 *   - la persona como dispersor (cilindro de 0,4 m) que se mueve al caminar y, quieta, respira
 *     (5 mm a 0,25 Hz) y oscila levemente.
 *
 * Al receptor se le añaden el control automático de ganancia (±4 % por paquete), ruido térmico
 * según la relación señal/ruido del RSSI real del enlace y la cuantización a int8 del ESP32.
 * El resultado tiene el formato del búfer del ESP32 para el L-LTF: 64 pares (imag, real) en el
 * orden 0…31, −32…−1; las subportadoras nulas (DC y bandas de guarda) valen 0.
 *
 * fieldAt() evalúa la misma suma de caminos en cualquier punto de la sala (como si hubiera un
 * receptor allí): es lo que dibuja la vista de la sala.
 *
 * Limitaciones (documentadas en docs/proyectos/presencia-wifi.md): 2D, solo reflexiones de primer
 * orden, sin difracción salvo la atenuación de Fresnel y sin otras personas ni interferencias.
 */

export const ROOM = { width: 6, depth: 4 } as const;
/** Posición del router en la sala (m); la placa queda a la distancia del enlace, a su derecha. */
export const ROUTER_POS = { x: 1, y: 2 } as const;
export const C = 299_792_458;
export const SC_SPACING = 312_500;
const WALL_GAMMA = 0.4;
/** Muebles fijos (posición en m y sección relativa). */
export const FURNITURE = [
  { x: 2.3, y: 0.5, s: 0.5 },
  { x: 4.6, y: 3.4, s: 0.6 },
  { x: 5.5, y: 1.1, s: 0.4 },
];
const PERSON_SECTION = 0.55;
export const PERSON_RADIUS = 0.2;

export type PersonMode = 'none' | 'still' | 'walking' | 'roaming';
export interface Person {
  mode: PersonMode;
  /** Posición en la sala (m). Caminando, va y viene en y cruzando el enlace a esta x. */
  x: number;
  y: number;
}
export const DEFAULT_PERSON: Person = { mode: 'none', x: 2.5, y: 2.6 };

export interface CsiLink {
  /** Distancia router–placa (m), recortada a la sala para la geometría. */
  distance: number;
  rssi: number;
  channel: number;
}

export type Pt = { x: number; y: number };

export const channelFreqHz = (ch: number) => (2407 + 5 * Math.min(13, Math.max(1, ch))) * 1e6;
/** Posición de la placa en la sala para una distancia de enlace. */
export const boardPos = (distance: number) => ({ x: ROUTER_POS.x + Math.min(ROOM.width - 1.4, Math.max(0.4, distance)), y: ROUTER_POS.y });

/** Recorrido por la sala: elipse centrada de 2,1 × 1,35 m recorrida a ≈ 1 m/s. */
const ROAM = { cx: 3.2, cy: 2, rx: 2.1, ry: 1.35 };
const ROAM_PERIOD = (2 * Math.PI * Math.sqrt((ROAM.rx ** 2 + ROAM.ry ** 2) / 2)) / 1.0;

/** Posición de la persona en el instante t (s). */
export function personAt(p: Person, t: number): Pt {
  if (p.mode === 'walking') {
    // Va y viene en y entre 0,5 y 3,5 m a 1 m/s, cruzando la línea router–placa.
    const span = 3;
    const u = (t * 1.0) % (2 * span);
    const y = 0.5 + (u < span ? u : 2 * span - u);
    const sway = 0.03 * Math.sin(2 * Math.PI * 1.8 * t); // balanceo del paso
    return { x: p.x + sway, y };
  }
  if (p.mode === 'roaming') {
    const a = (2 * Math.PI * t) / ROAM_PERIOD;
    const sway = 0.03 * Math.sin(2 * Math.PI * 1.8 * t);
    return { x: ROAM.cx + ROAM.rx * Math.cos(a) + sway * Math.cos(a), y: ROAM.cy + ROAM.ry * Math.sin(a) + sway * Math.sin(a) };
  }
  // Quieta: respiración (5 mm a 0,25 Hz) y pequeño vaivén postural (1,5 cm a 0,07 Hz).
  const breath = 0.005 * Math.sin(2 * Math.PI * 0.25 * t);
  const posture = 0.015 * Math.sin(2 * Math.PI * 0.07 * t + 1);
  return { x: p.x + breath, y: p.y + posture };
}

export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Distancia del punto p al segmento a–b y fracción a lo largo del segmento. */
export function toSegment(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1e-9;
  const u = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return { h: Math.hypot(a.x + u * dx - p.x, a.y + u * dy - p.y), u };
}

export interface Path {
  kind: 'directo' | 'pared' | 'mueble' | 'persona';
  len: number;
  amp: number;
  phase0: number;
}

/** Imágenes del transmisor en las 4 paredes (reflexiones de primer orden). */
const wallImages = (tx: Pt): Pt[] => [
  { x: -tx.x, y: tx.y },
  { x: 2 * ROOM.width - tx.x, y: tx.y },
  { x: tx.x, y: -tx.y },
  { x: tx.x, y: 2 * ROOM.depth - tx.y },
];

/** Factor de sombra del camino directo tx→rx por la persona en p (1 = sin sombra). */
export function shadowFactor(p: Pt, tx: Pt, rx: Pt, lambda: number) {
  const { h, u } = toSegment(p, tx, rx);
  const d0 = dist(tx, rx);
  const r1 = Math.sqrt((lambda * (u * d0) * ((1 - u) * d0)) / Math.max(d0, 1e-6));
  const inside = Math.max(0, h - PERSON_RADIUS) / Math.max(0.05, r1);
  return 1 - 0.55 * Math.exp(-inside * inside);
}

/** Todos los caminos entre tx y rx con la persona en p (o sin persona si p es null). */
export function pathsBetween(tx: Pt, rx: Pt, lambda: number, p: Pt | null): Path[] {
  const k = lambda / (4 * Math.PI);
  const d0 = dist(tx, rx);
  const paths: Path[] = [{ kind: 'directo', len: d0, amp: k / d0, phase0: 0 }];
  for (const im of wallImages(tx)) {
    const L = dist(im, rx);
    paths.push({ kind: 'pared', len: L, amp: (WALL_GAMMA * k) / L, phase0: Math.PI });
  }
  for (const f of FURNITURE) {
    const d1 = dist(tx, f), d2 = dist(f, rx);
    paths.push({ kind: 'mueble', len: d1 + d2, amp: (f.s * k * 0.6) / (d1 * d2), phase0: 0.7 });
  }
  if (p) {
    const d1 = dist(tx, p), d2 = dist(p, rx);
    paths.push({ kind: 'persona', len: d1 + d2, amp: (PERSON_SECTION * k * 0.6) / Math.max(0.3, d1 * d2), phase0: Math.PI / 3 });
    paths[0] = { ...paths[0], amp: paths[0].amp * shadowFactor(p, tx, rx, lambda) };
  }
  return paths;
}

/** Suma de caminos a una frecuencia: [re, im]. */
export function sumPaths(paths: Path[], f: number): [number, number] {
  let re = 0, im = 0;
  for (const p of paths) {
    const ph = p.phase0 - (2 * Math.PI * f * p.len) / C;
    re += p.amp * Math.cos(ph);
    im += p.amp * Math.sin(ph);
  }
  return [re, im];
}

/** Respuesta del canal sin ruido entre tx y rx en las 52 subportadoras útiles (k = −26…26, k ≠ 0). */
export function channelBetween(tx: Pt, rx: Pt, channel: number, person: Person, t: number): Map<number, [number, number]> {
  const fc = channelFreqHz(channel);
  const paths = pathsBetween(tx, rx, C / fc, person.mode === 'none' ? null : personAt(person, t));
  const out = new Map<number, [number, number]>();
  for (let sc = -26; sc <= 26; sc++) if (sc !== 0) out.set(sc, sumPaths(paths, fc + sc * SC_SPACING));
  return out;
}

/** Respuesta del canal router → placa (geometría fija de la sala para una distancia de enlace). */
export function channelResponse(link: CsiLink, person: Person, t: number): Map<number, [number, number]> {
  return channelBetween(ROUTER_POS, boardPos(link.distance), link.channel, person, t);
}

/** Generador pseudoaleatorio determinista (mulberry32) con salida normal. */
export function noiseSource(seed: number) {
  let s = seed >>> 0;
  const uni = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = s;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  return {
    uni,
    gauss: () => Math.sqrt(-2 * Math.log(Math.max(1e-12, uni()))) * Math.cos(2 * Math.PI * uni()),
  };
}

/** Convierte una respuesta de canal en un búfer CSI del ESP32 (AGC, ruido y cuantización). */
export function toEsp32Buffer(h: Map<number, [number, number]>, rssi: number, rng: ReturnType<typeof noiseSource>): Int8Array {
  let rms = 0;
  for (const [re, im] of h.values()) rms += re * re + im * im;
  rms = Math.sqrt(rms / h.size) || 1;
  const agc = (24 / rms) * (1 + 0.04 * (2 * rng.uni() - 1));
  const snrDb = Math.min(40, Math.max(0, rssi + 95));
  const sigma = (24 * 10 ** (-snrDb / 20)) / Math.SQRT2;
  const q = (v: number) => Math.max(-128, Math.min(127, Math.round(v)));

  const buf = new Int8Array(128);
  for (let i = 0; i < 64; i++) {
    const sc = i < 32 ? i : i - 64;
    const v = h.get(sc);
    if (!v) continue;
    buf[2 * i] = q(v[1] * agc + sigma * rng.gauss());
    buf[2 * i + 1] = q(v[0] * agc + sigma * rng.gauss());
  }
  return buf;
}

/**
 * Un paquete de CSI como lo entrega el ESP32: 128 bytes (imag, real) por subportadora, en el
 * orden 0…31, −32…−1. La ganancia automática deja la amplitud media en ≈ 24 unidades.
 */
export function csiFrame(link: CsiLink, person: Person, t: number, rng: ReturnType<typeof noiseSource>): Int8Array {
  return toEsp32Buffer(channelResponse(link, person, t), link.rssi, rng);
}

/** Paquete de CSI entre dos puntos cualesquiera de la sala. */
export function csiFrameBetween(tx: Pt, rx: Pt, channel: number, rssi: number, person: Person, t: number, rng: ReturnType<typeof noiseSource>) {
  return toEsp32Buffer(channelBetween(tx, rx, channel, person, t), rssi, rng);
}

/** Amplitudes |H| del búfer (igual que csip_amplitudes del firmware). */
export function amplitudes(buf: Int8Array) {
  const a = new Float64Array(64);
  for (let i = 0; i < 64; i++) a[i] = Math.hypot(buf[2 * i], buf[2 * i + 1]);
  return a;
}

/**
 * Campo del transmisor en cada punto de una rejilla de la sala, a la frecuencia f, con y sin la
 * persona: es la "imagen" de cómo la persona deforma el campo (sombra y ondas dispersadas).
 * Devuelve |E| con persona, |E₀| sin ella y |E − E₀| (la perturbación), en Float32Array de nx·ny.
 */
export function fieldMap(tx: Pt, f: number, p: Pt | null, nx: number, ny: number) {
  const lambda = C / f;
  const kw = (2 * Math.PI * f) / C;
  const k = lambda / (4 * Math.PI);
  const images = wallImages(tx);
  const field = new Float32Array(nx * ny);
  const pert = new Float32Array(nx * ny);
  const empty = new Float32Array(nx * ny);
  const dp = p ? dist(tx, p) : 0;
  for (let j = 0; j < ny; j++) {
    const y = ((j + 0.5) / ny) * ROOM.depth;
    for (let i = 0; i < nx; i++) {
      const x = ((i + 0.5) / nx) * ROOM.width;
      const r = { x, y };
      // Camino directo (y su sombra), paredes y muebles: E₀ sin persona.
      const d0 = Math.max(0.05, dist(tx, r));
      let dre = (k / d0) * Math.cos(-kw * d0), dim = (k / d0) * Math.sin(-kw * d0);
      let re = 0, im = 0;
      for (const w of images) {
        const L = Math.max(0.05, dist(w, r));
        const a = (WALL_GAMMA * k) / L, ph = Math.PI - kw * L;
        re += a * Math.cos(ph);
        im += a * Math.sin(ph);
      }
      for (const fu of FURNITURE) {
        const d1 = dist(tx, fu), d2 = Math.max(0.05, dist(fu, r));
        const a = (fu.s * k * 0.6) / (d1 * d2), ph = 0.7 - kw * (d1 + d2);
        re += a * Math.cos(ph);
        im += a * Math.sin(ph);
      }
      const re0 = re + dre, im0 = im + dim;
      if (p) {
        const s = shadowFactor(p, tx, r, lambda);
        dre *= s;
        dim *= s;
        const d2 = Math.max(0.05, dist(p, r));
        const a = (PERSON_SECTION * k * 0.6) / Math.max(0.3, dp * d2), ph = Math.PI / 3 - kw * (dp + d2);
        re += a * Math.cos(ph);
        im += a * Math.sin(ph);
      }
      re += dre;
      im += dim;
      field[j * nx + i] = Math.hypot(re, im);
      pert[j * nx + i] = Math.hypot(re - re0, im - im0);
      empty[j * nx + i] = Math.hypot(re0, im0);
    }
  }
  return { field, pert, empty };
}
