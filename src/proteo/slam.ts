/**
 * SLAM (Fase 13): corregir la odometría con lo que ven las cámaras.
 *
 * Cada nube nueva, antes de añadirse al mapa, se encaja con lo que el mapa ya tiene: se prueban
 * pequeños desplazamientos y giros de la pose y se queda el que pone más puntos de obstáculo de la
 * nube sobre celdas de obstáculo del mapa (encaje correlativo, de grueso a fino). Si el mejor encaje
 * es claramente mejor que no moverse, se corrige la odometría. Así la deriva no se acumula mientras
 * vea paredes u objetos que ya estaban en el mapa.
 *
 * Solo usa la nube nivelada (sin el propio cuerpo), el mapa y la pose de la odometría.
 */
import { Odometry, type Pose2, type WorldMap } from './worldmap';

export interface MatchResult {
  dx: number;
  dz: number;
  dyaw: number;
  /** Encaje sin mover y con la mejor corrección (puntos sobre obstáculo; los vecinos cuentan 0,4). */
  base: number;
  score: number;
  used: boolean;
}

export const SLAM = {
  /** Puntos de obstáculo que se usan como mucho en cada encaje. */
  points: 160,
  /** Búsqueda gruesa: ±2 pasos de 3 cm y de 0,6°; la fina, ±1 paso de 1 cm y 0,2° alrededor. */
  coarse: { step: 0.03, yaw: (0.6 * Math.PI) / 180, n: 2 },
  fine: { step: 0.01, yaw: (0.2 * Math.PI) / 180, n: 1 },
  /** Obstáculos que tiene que tener ya el mapa, y cuánto mejor tiene que ser el encaje para corregir. */
  minCells: 40,
  gain: 1.1,
  minScore: 25,
};

/** Puntos de la nube (marco nivelado del robot, x-z) que tocan algo alto: los que sirven para encajar. */
export function scorer(map: WorldMap) {
  const obs = (x: number, z: number) => map.get(x, z)?.cls === 'obstaculo';
  return (pts: [number, number][], p: Pose2) => {
    let s = 0;
    for (const [x, z] of pts) {
      const [ox, oz] = Odometry.toOdom(p, x, z);
      if (obs(ox, oz)) s += 1;
      else if (obs(ox + map.cell, oz) || obs(ox - map.cell, oz) || obs(ox, oz + map.cell) || obs(ox, oz - map.cell)) s += 0.4;
    }
    return s;
  };
}

/** Busca la corrección de la pose `p` que mejor encaja `pts` con el mapa. */
export function match(map: WorldMap, pts: [number, number][], p: Pose2): MatchResult {
  const none = { dx: 0, dz: 0, dyaw: 0, base: 0, score: 0, used: false };
  if (map.counts.obstaculo < SLAM.minCells || pts.length < 10) return none;
  const step = Math.max(1, Math.floor(pts.length / SLAM.points));
  const sub = pts.filter((_, i) => i % step === 0);
  const score = scorer(map);
  const at = (dx: number, dz: number, dyaw: number) => score(sub, { ...p, x: p.x + dx, z: p.z + dz, yaw: p.yaw + dyaw });
  let best = { dx: 0, dz: 0, dyaw: 0, s: at(0, 0, 0) };
  const base = best.s;
  for (const g of [SLAM.coarse, SLAM.fine]) {
    const c = { ...best };
    for (let i = -g.n; i <= g.n; i++)
      for (let j = -g.n; j <= g.n; j++)
        for (let k = -g.n; k <= g.n; k++) {
          const s = at(c.dx + i * g.step, c.dz + j * g.step, c.dyaw + k * g.yaw);
          if (s > best.s) best = { dx: c.dx + i * g.step, dz: c.dz + j * g.step, dyaw: c.dyaw + k * g.yaw, s };
        }
  }
  const used = best.s >= SLAM.minScore && best.s > base * SLAM.gain;
  return { dx: best.dx, dz: best.dz, dyaw: best.dyaw, base, score: best.s, used };
}
