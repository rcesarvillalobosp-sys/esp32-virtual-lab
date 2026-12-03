/**
 * Tres ruedas (Proteo v2): posturas con una extremidad levantada, para seguir rodando sobre las otras tres.
 *
 * En la postura de cuatro ruedas, el centro de masa está en el centro y 3 cm por delante del punto medio
 * entre ejes. Si se levanta una mano, queda 10 cm fuera del triángulo de las otras tres: el lado mano–pie
 * opuesto le pasa por el otro lado. Como un perro de tres patas, el robot recoloca antes las ruedas bajo el
 * cuerpo: los pies más adelante y hacia el lado de la mano que apoya. Levantando un pie, el triángulo
 * de las dos manos y el otro pie ya lo contiene.
 *
 * La postura se busca con la cinemática (no a mano): descenso por coordenadas sobre unos pocos
 * desplazamientos de las ruedas de apoyo, maximizando el margen del centro de masa al borde del
 * triángulo, con la cinemática inversa de cada extremidad y sus topes. Una rueda no se puede arrastrar
 * de lado (se probó: el robot giraba 25° y volcaba), así que cada una que cambia de sitio da un paso.
 */
import * as THREE from 'three';
import { centerOfMass, forwardKinematics, type JointAngles, type V3 } from './model';
import { CORNERS, FOUR_SUSP } from './poses';
import { limbIK, wheelPose } from './limbik';
import { Crawl } from './crawl';

const A0 = new THREE.Quaternion(FOUR_SUSP.attitude.x, FOUR_SUSP.attitude.y, FOUR_SUSP.attitude.z, FOUR_SUSP.attitude.w);

/** Cuánto se levanta la rueda de la extremidad libre (m). */
export const LIFT_H = 0.1;

export interface ThreeStance {
  lifted: number;
  /** Juntas con la extremidad levantada, y con ella aún apoyada (las otras ya recolocadas). */
  q: JointAngles;
  pre: JointAngles;
  /**
   * Cómo llegar desde cuatro ruedas: las ruedas de apoyo que hay que recolocar, una a una y en este orden
   * (cada una se levanta y se pone en su sitio con las otras tres apoyadas), y las juntas al acabar cada paso.
   */
  moves: { limb: number; q: JointAngles }[];
  /** Ruedas respecto al torso (marco del suelo, sin rumbo). */
  offsets: V3[];
  /** Margen del centro de masa en el triángulo (m) y el del peor de los pasos para llegar. */
  margin: number;
  stepMargin: number;
  com: V3;
}

/** Centro de masa respecto al torso con unas juntas (torso en la orientación de cuatro ruedas). */
export function comOf(q: JointAngles): V3 {
  const c = centerOfMass(forwardKinematics({ p: { x: 0, y: 0, z: 0 }, q: FOUR_SUSP.attitude }, q));
  return { x: c.x, y: c.y, z: c.z };
}

/** Juntas que ponen cada rueda en `targets` (desde `seed`); error de la peor. */
function place(targets: V3[], seed: JointAngles, only = [0, 1, 2, 3]) {
  const q = { ...seed };
  let err = 0;
  for (const i of only) {
    const r = limbIK(CORNERS[i], targets[i], A0, q, 20);
    Object.assign(q, r.q);
    err = Math.max(err, r.err);
  }
  return { q, err };
}

const perms = (a: number[]): number[][] => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])));

const cache = new Map<number, ThreeStance | null>();

/**
 * Postura sobre tres ruedas con `lifted` en el aire, desde la de cuatro ruedas con suspensión. Se calcula
 * una vez por extremidad. Las ruedas de apoyo que cambian de sitio se recolocan antes con un paso cada una,
 * apoyado en las otras tres, y cada paso tiene que dejar el centro de masa dentro de su triángulo.
 * Puntuación blanda: lo que falta para cumplir cada condición resta mucho, y así el descenso por coordenadas
 * puede salir de una postura que aún no vale. null si no hay ninguna que valga.
 */
export function threeStance(lifted: number): ThreeStance | null {
  if (cache.has(lifted)) return cache.get(lifted)!;
  const base = FOUR_SUSP.q;
  const o0 = CORNERS.map((c) => wheelPose(c, base, A0).p);
  const hand = lifted < 2;
  const other = hand ? 1 - lifted : 5 - lifted;
  const side = Math.sign(o0[other].z);
  const support = [0, 1, 2, 3].filter((i) => i !== lifted);
  // Desplazamientos: z de la pareja hacia el centro; de las otras dos, x hacia el centro de masa, z común hacia la pareja y separación.
  const apply = (d: number[]) =>
    o0.map((p, i) => {
      const v = p.clone();
      if (i === lifted) return v;
      if (i === other) v.z -= side * d[0];
      else {
        v.x += (hand ? 1 : -1) * d[1];
        v.z += side * d[2] + Math.sign(p.z) * d[3];
      }
      return v;
    });
  const score = (d: number[]) => {
    const t = apply(d);
    const { q, err } = place(t, base, support);
    const m = Crawl.margin(comOf(q), support.map((i) => t[i]));
    // El orden de los pasos para llegar que deja más margen en el peor.
    let plan = { order: [] as number[], ms: Infinity, qs: [] as JointAngles[] };
    const moving = support.filter((i) => t[i].distanceTo(o0[i]) > 0.005);
    if (moving.length) plan.ms = -Infinity;
    for (const order of perms(moving)) {
      let pts = o0.map((p) => p.clone()),
        qq = { ...base },
        ms = Infinity;
      const qs: JointAngles[] = [];
      for (const i of order) {
        ms = Math.min(ms, Crawl.margin(comOf(qq), [0, 1, 2, 3].filter((k) => k !== i).map((k) => pts[k])));
        pts = pts.map((p, k) => (k === i ? t[i].clone() : p));
        qq = place(pts, qq, [i]).q;
        qs.push(qq);
      }
      if (ms > plan.ms) plan = { order, ms, qs };
    }
    const bad = Math.max(0, err - 0.003) + Math.max(0, 0.02 - m) + Math.max(0, 0.015 - plan.ms);
    // Se prefiere moverse poco: 1 cm de margen vale 10 cm de desplazamiento.
    const s = Math.min(m, plan.ms) - 0.1 * d.reduce((a, x) => a + Math.abs(x), 0);
    return { s: s - 20 * bad, ok: bad < 1e-4, q, t, m, ...plan };
  };
  let d = [0, 0, 0, 0];
  let best = score(d);
  for (const step of [0.04, 0.02, 0.01, 0.005])
    for (let it = 0; it < 15; it++) {
      let moved = false;
      for (let k = 0; k < d.length; k++)
        for (const sg of [1, -1]) {
          const dd = d.map((x, j) => (j === k ? x + sg * step : x));
          const r = score(dd);
          if (r.s > best.s) {
            best = r;
            d = dd;
            moved = true;
          }
        }
      if (!moved) break;
    }
  if (!best.ok) {
    cache.set(lifted, null);
    return null;
  }
  // Extremidad libre: su rueda, `LIFT_H` más arriba y algo hacia el centro.
  const up = new THREE.Vector3(o0[lifted].x, o0[lifted].y + LIFT_H, o0[lifted].z * 0.8);
  const { q } = place(best.t.map((p, i) => (i === lifted ? up : p)), best.q, [lifted]);
  const c = comOf(q);
  const offsets = best.t.map((p, i) => (i === lifted ? up : p)).map((p) => ({ x: p.x, y: p.y, z: p.z }));
  const st: ThreeStance = {
    lifted,
    q,
    pre: best.q,
    moves: best.order.map((limb, k) => ({ limb, q: best.qs[k] })),
    offsets,
    margin: Crawl.margin(c, support.map((i) => offsets[i])),
    stepMargin: best.ms,
    com: c,
  };
  cache.set(lifted, st);
  return st;
}

/**
 * Reparto del peso entre las tres ruedas de apoyo (exacto con tres puntos: coordenadas baricéntricas del
 * centro de masa en el triángulo). `pts`: las cuatro ruedas; la levantada no carga.
 */
export function threeLoads(com: { x: number; z: number }, pts: { x: number; z: number }[], lifted: number, W: number) {
  const idx = [0, 1, 2, 3].filter((i) => i !== lifted);
  const [a, b, c] = idx.map((i) => pts[i]);
  const det = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z);
  const lb = ((com.x - a.x) * (c.z - a.z) - (c.x - a.x) * (com.z - a.z)) / det;
  const lc = ((b.x - a.x) * (com.z - a.z) - (com.x - a.x) * (b.z - a.z)) / det;
  const w = [1 - lb - lc, lb, lc].map((x) => Math.max(0, x));
  const sum = w.reduce((s, x) => s + x, 0) || 1;
  const f = [0, 0, 0, 0];
  idx.forEach((i, k) => (f[i] = (W * w[k]) / sum));
  return f;
}

