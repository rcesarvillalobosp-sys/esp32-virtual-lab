/**
 * Generador procedural de terrenos para el hexápodo (y para la futura generación 2).
 *
 * Una semilla, un tipo de escenario y una dificultad (1–5) dan SIEMPRE el mismo terreno: sirve
 * para entrenar con unas semillas y evaluar con otras (terrenos nuevos de verdad).
 *
 * Construcción (3 × 2 m, x de 0 a 3, z de −1 a 1):
 * - Suelo de baldosas de 25 cm, cada una de su material. Los suelos blandos y el agua usan el
 *   modelo de soil.ts (se hunde el pie). Un hueco es una baldosa que falta sobre un foso de 12 cm,
 *   más hondo de lo que alcanza una pata.
 * - Zona de salida (x < 0,5 m) de hormigón, sin obstáculos.
 * - Cinco franjas de 0,5 m a lo largo de x, cada una con un elemento elegido según el tipo de
 *   escenario: rocas fijas, piedras sueltas (se mueven al pisarlas), suelo blando, charcos, hielo,
 *   escalón, rampa, escombros, grieta, hueco, túnel o un obstáculo que se mueve.
 * - Paredes de 15 cm alrededor.
 */
import type { Surface, TerrainPiece } from './world';

export const SCENARIOS = {
  mixto: { label: 'Mixto', description: 'un poco de todo' },
  rocoso: { label: 'Rocoso', description: 'rocas fijas, piedras sueltas y escalones' },
  blando: { label: 'Arena, barro y charcos', description: 'suelos que se hunden y resbalan' },
  escombros: { label: 'Escombros', description: 'piezas sueltas e inclinadas, chapa y grietas' },
  galeria: { label: 'Galería', description: 'túneles con techo bajo, suelo de tierra y obstáculos que se mueven' },
  huecos: { label: 'Huecos y grietas', description: 'baldosas que faltan sobre un foso y grietas' },
  hielo: { label: 'Hielo y pendientes', description: 'placas de hielo y rampas' },
} as const;
export type ScenarioKind = keyof typeof SCENARIOS;

export interface TerrainSpec {
  kind: ScenarioKind;
  seed: number;
  /** 1 (fácil) a 5 (muy difícil). */
  difficulty: number;
}

export interface GeneratedTerrain {
  pieces: TerrainPiece[];
  /** Dónde empieza el robot y adónde debería llegar. */
  start: { x: number; z: number; ground: number };
  goal: { x: number; z: number };
  /** Qué hay en cada franja (para enseñarlo y para el informe). */
  bands: { x0: number; x1: number; feature: Feature }[];
}

export type Feature =
  | 'rocas'
  | 'piedras sueltas'
  | 'arena'
  | 'tierra suelta'
  | 'barro'
  | 'charco'
  | 'hielo'
  | 'escalón'
  | 'rampa'
  | 'escombros'
  | 'grieta'
  | 'hueco'
  | 'túnel'
  | 'obstáculo móvil'
  | 'chapa';

const MENU: Record<ScenarioKind, Feature[]> = {
  mixto: ['rocas', 'piedras sueltas', 'arena', 'barro', 'charco', 'hielo', 'escalón', 'rampa', 'escombros', 'grieta', 'hueco', 'túnel', 'obstáculo móvil'],
  rocoso: ['rocas', 'rocas', 'piedras sueltas', 'piedras sueltas', 'escalón', 'escombros'],
  blando: ['arena', 'arena', 'tierra suelta', 'barro', 'barro', 'charco'],
  escombros: ['escombros', 'escombros', 'piedras sueltas', 'chapa', 'grieta', 'rocas'],
  galeria: ['túnel', 'túnel', 'obstáculo móvil', 'tierra suelta', 'piedras sueltas', 'charco'],
  huecos: ['hueco', 'hueco', 'grieta', 'grieta', 'escalón', 'rocas'],
  hielo: ['hielo', 'hielo', 'rampa', 'rampa', 'charco', 'escalón'],
};

/** Pseudoaleatorio con semilla (congruencial lineal, el mismo que en el resto del proyecto). */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const TILE = 0.25;
const W = 3, D = 2;
const NX = W / TILE, NZ = D / TILE;
const START = 0.5;
const BAND = 0.5;

export function generateTerrain(spec: TerrainSpec): GeneratedTerrain {
  const r = rng(spec.seed * 7919 + spec.difficulty * 31 + Object.keys(SCENARIOS).indexOf(spec.kind) * 104729);
  const d = Math.max(1, Math.min(5, Math.round(spec.difficulty)));
  const between = (a: number, b: number) => a + (b - a) * r();
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const pieces: TerrainPiece[] = [];
  const bands: GeneratedTerrain['bands'] = [];
  /** Grietas: centro, ancho y extensión en z. */
  const cracks: { xc: number; w: number; z0: number; z1: number }[] = [];

  // Material de cada baldosa (null = hueco) y las franjas.
  const tile: (Surface | null)[][] = Array.from({ length: NX }, () => Array<Surface | null>(NZ).fill('hormigon'));
  const setTiles = (x0: number, x1: number, z0: number, z1: number, m: Surface | null) => {
    for (let i = 0; i < NX; i++)
      for (let j = 0; j < NZ; j++) {
        const cx = (i + 0.5) * TILE, cz = -D / 2 + (j + 0.5) * TILE;
        if (cx > x0 && cx < x1 && cz > z0 && cz < z1) tile[i][j] = m;
      }
  };

  for (let b = 0; b < (W - START) / BAND; b++) {
    const x0 = START + b * BAND, x1 = x0 + BAND;
    const feature = pick(MENU[spec.kind]);
    bands.push({ x0, x1, feature });
    // Zona del elemento: toda la franja o una parte, según la dificultad (más difícil, más ancho).
    const span = Math.min(D, 0.75 + 0.25 * d + between(-0.25, 0.25));
    const zc = between(-0.5, 0.5) * (D - span);
    const z0 = zc - span / 2, z1 = zc + span / 2;
    switch (feature) {
      case 'arena':
      case 'tierra suelta':
      case 'barro':
      case 'charco':
      case 'hielo':
      case 'chapa': {
        const m: Surface = feature === 'arena' ? 'arena' : feature === 'tierra suelta' ? 'tierraSuelta' : feature === 'barro' ? 'barro' : feature === 'charco' ? 'agua' : feature === 'hielo' ? 'hielo' : 'metal';
        setTiles(x0, x1, z0, z1, m);
        break;
      }
      case 'hueco': {
        // Una o dos baldosas que faltan (el foso está a 12 cm).
        const n = d >= 4 ? 2 : 1;
        for (let k = 0; k < n; k++) {
          const i = Math.floor(x0 / TILE) + Math.floor(r() * (BAND / TILE));
          const j = Math.floor(r() * NZ);
          tile[i][j] = null;
        }
        break;
      }
      case 'grieta': {
        // Una grieta a lo ancho: una ranura de 3–8 cm sin suelo, sobre el foso.
        const w = 0.02 + 0.012 * d;
        const xc = between(x0 + 0.1, x1 - 0.1);
        // El suelo de esa zona se hace en dos losas con la ranura entre medias (abajo).
        setTiles(x0, x1, z0, z1, 'hormigon');
        cracks.push({ xc, w, z0, z1 });
        break;
      }
      case 'rocas': {
        const n = 2 + 2 * d;
        for (let k = 0; k < n; k++) {
          const h = 0.008 + 0.006 * d * r();
          pieces.push({
            kind: 'box',
            name: `Roca (${Math.round(h * 100)} cm)`,
            pos: { x: between(x0 + 0.04, x1 - 0.04), y: h / 2 - 0.002, z: between(z0, z1) },
            half: { x: between(0.015, 0.04), y: h / 2, z: between(0.015, 0.04) },
            rotY: between(0, Math.PI),
            surface: 'roca',
          });
        }
        break;
      }
      case 'piedras sueltas': {
        const n = 4 + 3 * d;
        for (let k = 0; k < n; k++) {
          const s = 0.006 + 0.0025 * d * r();
          pieces.push({ kind: 'box', name: 'Piedra suelta', pos: { x: between(x0, x1), y: s + 0.001, z: between(z0, z1) }, half: { x: s, y: s * 0.8, z: s * 1.1 }, rotY: between(0, Math.PI), surface: 'roca', dynamic: { density: 2600 } });
        }
        break;
      }
      case 'escalón': {
        const h = 0.01 + 0.008 * d; // 1,8 a 5 cm
        pieces.push({ kind: 'box', name: `Escalón de ${(h * 100).toFixed(1)} cm`, pos: { x: (x0 + x1) / 2 + 0.05, y: h / 2, z: zc }, half: { x: BAND / 2 - 0.05, y: h / 2, z: span / 2 }, surface: 'hormigon' });
        break;
      }
      case 'rampa': {
        const ang = ((3 + 2.5 * d) * Math.PI) / 180; // 5,5° a 15,5°
        const len = BAND * 0.6, rise = len * Math.tan(ang);
        pieces.push({ kind: 'box', name: `Rampa de ${Math.round((ang * 180) / Math.PI)}°`, pos: { x: x0 + len / 2, y: rise / 2 - 0.006, z: zc }, half: { x: len / 2 / Math.cos(ang), y: 0.006, z: span / 2 }, rotZ: ang, surface: 'hormigon' });
        pieces.push({ kind: 'box', name: 'Meseta de la rampa', pos: { x: x0 + len + (BAND - len) / 2, y: rise / 2, z: zc }, half: { x: (BAND - len) / 2, y: rise / 2, z: span / 2 }, surface: 'hormigon' });
        break;
      }
      case 'escombros': {
        const n = 3 + 2 * d;
        for (let k = 0; k < n; k++) {
          const h = 0.006 + 0.005 * d * r();
          pieces.push({
            kind: 'box',
            name: 'Escombro',
            pos: { x: between(x0, x1), y: h / 2, z: between(z0, z1) },
            half: { x: between(0.02, 0.06), y: h / 2, z: between(0.01, 0.03) },
            rotY: between(0, Math.PI),
            rotZ: between(-0.25, 0.25),
            surface: pick(['hormigon', 'metal', 'roca'] as Surface[]),
            ...(r() < 0.4 ? { dynamic: { density: 1800 } } : {}),
          });
        }
        break;
      }
      case 'túnel': {
        // Paredes laterales y techo a 16–22 cm (el robot mide ≈ 12 cm con el cuerpo alto).
        const h = 0.22 - 0.012 * d;
        const half = Math.max(0.22, 0.4 - 0.03 * d);
        for (const side of [-1, 1]) pieces.push({ kind: 'box', name: 'Pared del túnel', pos: { x: (x0 + x1) / 2, y: h / 2, z: zc + side * (half + 0.01) }, half: { x: BAND / 2, y: h / 2, z: 0.01 }, surface: 'roca' });
        pieces.push({ kind: 'box', name: `Techo del túnel (${Math.round(h * 100)} cm)`, pos: { x: (x0 + x1) / 2, y: h + 0.01, z: zc }, half: { x: BAND / 2, y: 0.01, z: half + 0.02 }, surface: 'roca' });
        setTiles(x0, x1, zc - half, zc + half, 'tierraCompacta');
        break;
      }
      case 'obstáculo móvil': {
        pieces.push({ kind: 'box', name: 'Obstáculo móvil', pos: { x: (x0 + x1) / 2, y: 0.04, z: 0 }, half: { x: 0.04, y: 0.04, z: 0.08 }, surface: 'metal', moving: { amplitude: 0.5 + 0.08 * d, period: 9 - d, axis: 'z' } });
        break;
      }
    }
  }

  // Suelo: una losa por baldosa (las que no son hueco). Las de las grietas se parten en dos.
  for (let i = 0; i < NX; i++)
    for (let j = 0; j < NZ; j++) {
      const m = tile[i][j];
      if (!m) continue;
      const cx = (i + 0.5) * TILE, cz = -D / 2 + (j + 0.5) * TILE;
      const crack = cracks.find((c) => Math.abs(c.xc - cx) < TILE / 2 && cz > c.z0 && cz < c.z1);
      const slab = (x0: number, x1: number) =>
        x1 - x0 > 0.002 && pieces.push({ kind: 'box', name: 'Suelo', pos: { x: (x0 + x1) / 2, y: -0.025, z: cz }, half: { x: (x1 - x0) / 2, y: 0.025, z: TILE / 2 }, surface: m });
      if (crack) {
        slab(cx - TILE / 2, crack.xc - crack.w / 2);
        slab(crack.xc + crack.w / 2, cx + TILE / 2);
      } else slab(cx - TILE / 2, cx + TILE / 2);
    }
  // Foso bajo todo (12 cm): si un pie o el robot caen por un hueco, aterrizan ahí.
  pieces.push({ kind: 'box', name: 'Fondo del foso', pos: { x: W / 2, y: -0.12 - 0.025, z: 0 }, half: { x: W / 2, y: 0.025, z: D / 2 }, surface: 'roca' });
  const wall = (x: number, z: number, hx: number, hz: number) => pieces.push({ kind: 'box', name: 'Pared', pos: { x, y: 0.075 - 0.06, z }, half: { x: hx, y: 0.135, z: hz }, surface: 'pared' });
  wall(W / 2, -D / 2 - 0.01, W / 2 + 0.02, 0.01);
  wall(W / 2, D / 2 + 0.01, W / 2 + 0.02, 0.01);
  wall(-0.01, 0, 0.01, D / 2 + 0.02);
  wall(W + 0.01, 0, 0.01, D / 2 + 0.02);

  return { pieces, start: { x: 0.25, z: 0, ground: 0 }, goal: { x: W - 0.25, z: 0 }, bands };
}
