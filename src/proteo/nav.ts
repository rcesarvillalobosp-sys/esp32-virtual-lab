/**
 * Navegación (Fase 13): ir a un punto del mapa en cuatro ruedas.
 *
 * - **Plan.** A* sobre las celdas de 5 cm del mapa. Los obstáculos y los huecos se engordan con el
 *   radio que barre el robot al girar en el sitio (más un margen), así el camino nunca le hace rozar.
 *   Lo que no ha visto se puede cruzar, pero cuesta más: prefiere el suelo visto. Se replanifica cada
 *   medio segundo, porque el mapa crece al avanzar.
 * - **Seguimiento.** Persecución pura: apunta a un punto del camino a 40 cm, sin curvas de menos de
 *   70 cm de radio: más cerradas, la dirección de las manos gira mucho los brazos y vuelca de lado. Si el
 *   error de rumbo es grande, gira despacio en un arco de ese radio. Girar en el sitio apenas gira y no se usa.
 * - **Seguridad.** El freno por cámaras sigue debajo: limita la velocidad que pide la navegación.
 *
 * Solo usa el mapa, la odometría (corregida por el SLAM) y la huella calculada con los encoders.
 */
import type { Guard } from './perception';
import type { WorldMap } from './worldmap';

export type NavState = 'parado' | 'siguiendo' | 'girando' | 'llegado' | 'sin camino' | 'bloqueado';

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Si un camino sigue libre: ningún obstáculo ni hueco a menos de `radius` de sus puntos. */
export function clear(map: WorldMap, path: [number, number][], radius: number) {
  const c = map.cell,
    r = Math.ceil(radius / c);
  return path.every(([x, z]) => {
    const [i, j] = [Math.floor(x / c), Math.floor(z / c)];
    for (let a = -r; a <= r; a++)
      for (let b = -r; b <= r; b++) if (a * a + b * b <= r * r && (map.cells.get(`${i + a},${j + b}`)?.cls ?? 'libre') !== 'libre') return false;
    return true;
  });
}

const length = (p: [number, number][]) => p.reduce((a, q, i) => (i ? a + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);

/** Camino de celdas libres de `from` a `to` (marco de la odometría), o null si no hay. */
export function plan(map: WorldMap, from: [number, number], to: [number, number], radius: number, pad = 2): [number, number][] | null {
  const c = map.cell;
  const ix = (x: number) => Math.floor(x / c);
  const [sx, sz, gx, gz] = [ix(from[0]), ix(from[1]), ix(to[0]), ix(to[1])];
  const P = Math.ceil(pad / c);
  const [x0, x1, z0, z1] = [Math.min(sx, gx) - P, Math.max(sx, gx) + P, Math.min(sz, gz) - P, Math.max(sz, gz) + P];
  const W = x1 - x0 + 1;
  const id = (i: number, j: number) => (j - z0) * W + (i - x0);
  // Celdas prohibidas: a menos de `radius` de un obstáculo o un hueco.
  const blocked = new Uint8Array(W * (z1 - z0 + 1));
  const r = Math.ceil(radius / c);
  for (const [k, cell] of map.cells) {
    if (cell.cls === 'libre') continue;
    const [i, j] = k.split(',').map(Number);
    if (i < x0 - r || i > x1 + r || j < z0 - r || j > z1 + r) continue;
    for (let a = -r; a <= r; a++)
      for (let b = -r; b <= r; b++) {
        const [u, w] = [i + a, j + b];
        if (a * a + b * b <= r * r && u >= x0 && u <= x1 && w >= z0 && w <= z1) blocked[id(u, w)] = 1;
      }
  }
  // Alrededor del robot (15 cm) no se prohíbe nada que no sea un obstáculo: si no, al acercarse
  // demasiado a una pared no podría salir.
  const e = Math.round(0.15 / c);
  for (let a = -e; a <= e; a++)
    for (let b = -e; b <= e; b++) {
      const [u, w] = [sx + a, sz + b];
      if (u >= x0 && u <= x1 && w >= z0 && w <= z1 && map.cells.get(`${u},${w}`)?.cls !== 'obstaculo') blocked[id(u, w)] = 0;
    }
  if (blocked[id(gx, gz)]) return null;
  const g = new Float64Array(W * (z1 - z0 + 1)).fill(Infinity);
  const from_ = new Int32Array(g.length).fill(-1);
  const h = (i: number, j: number) => Math.hypot(i - gx, j - gz);
  // Montículo binario de [f, índice].
  const heap: [number, number][] = [];
  const push = (e: [number, number]) => {
    heap.push(e);
    for (let k = heap.length - 1; k > 0; ) {
      const p = (k - 1) >> 1;
      if (heap[p][0] <= heap[k][0]) break;
      [heap[p], heap[k]] = [heap[k], heap[p]];
      k = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let k = 0; ; ) {
        const [a, b] = [2 * k + 1, 2 * k + 2];
        let m = k;
        if (a < heap.length && heap[a][0] < heap[m][0]) m = a;
        if (b < heap.length && heap[b][0] < heap[m][0]) m = b;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  g[id(sx, sz)] = 0;
  push([h(sx, sz), id(sx, sz)]);
  const goal = id(gx, gz);
  while (heap.length) {
    const [, k] = pop();
    if (k === goal) break;
    const [i, j] = [(k % W) + x0, Math.floor(k / W) + z0];
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const [u, w] = [i + a, j + b];
      if (u < x0 || u > x1 || w < z0 || w > z1) continue;
      const n = id(u, w);
      if (blocked[n]) continue;
      const seen = map.cells.has(`${u},${w}`);
      const cost = g[k] + Math.hypot(a, b) * (seen ? 1 : 1.5);
      if (cost < g[n]) {
        g[n] = cost;
        from_[n] = k;
        push([cost + h(u, w), n]);
      }
    }
  }
  if (!Number.isFinite(g[goal])) return null;
  const path: [number, number][] = [];
  for (let k = goal; k >= 0; k = from_[k]) path.unshift([((k % W) + x0 + 0.5) * c, (Math.floor(k / W) + z0 + 0.5) * c]);
  return path;
}

export class Navigator {
  readonly p = { lookahead: 0.4, v: 0.3, tol: 0.1, vTurn: 0.12, rMin: 0.7, room: 0.25, turnRate: 0.3, turnAt: 0.6, replan: 0.5, margin: 0.05, stuck: 3 };
  goal: [number, number] | null = null;
  path: [number, number][] = [];
  info = { state: 'parado' as NavState, dist: 0, err: 0, plans: 0 };
  private nextPlan = 0;
  private backUntil = 0;
  /** Alejándose recto del punto que quedaba dentro del círculo de giro: 1 delante, −1 atrás. */
  private inside = 0;
  private stoppedSince: number | null = null;

  go(x: number, z: number) {
    this.goal = [x, z];
    this.path = [];
    this.radius = 0;
    this.nextPlan = 0;
    this.stoppedSince = null;
    this.inside = 0;
    this.info = { state: 'siguiendo', dist: 0, err: 0, plans: 0 };
  }
  stop() {
    this.goal = null;
    this.path = [];
    this.info.state = 'parado';
  }
  /** Con destino y sin haber llegado ni quedado bloqueado (sin camino vuelve a intentarlo). */
  get active() {
    return this.goal !== null && this.info.state !== 'llegado' && this.info.state !== 'bloqueado' && this.info.state !== 'parado';
  }
  /** Radio de planificación, fijado al dar el destino (la huella oscila un poco al moverse). */
  private radius = 0;

  private nearest(x: number, z: number) {
    return this.path.reduce((b, q, i) => (Math.hypot(q[0] - x, q[1] - z) < Math.hypot(this.path[b][0] - x, this.path[b][1] - z) ? i : b), 0);
  }

  /** Radio que barre el robot al girar en el sitio alrededor del torso. */
  static radius(g: Guard) {
    const f = g.footprint;
    return Math.hypot(Math.max(f.front, -f.back), f.half);
  }

  /**
   * [avance, giro] que pide la navegación en este paso. El giro cambia como mucho `turnRate` rad/s²:
   * cambiar de golpe el sentido de giro mueve los brazos (dirección de las manos) y vuelca de lado.
   */
  step(t: number, g: Guard): [number, number] {
    const [v, w] = this.raw(t, g);
    const dt = Math.min(0.05, Math.max(0, t - this.lastT));
    this.lastT = t;
    this.turn += Math.max(-this.p.turnRate * dt, Math.min(this.p.turnRate * dt, w - this.turn));
    return [v, this.turn];
  }
  private turn = 0;
  private lastT = 0;

  private raw(t: number, g: Guard): [number, number] {
    if (!this.goal || !g.map || !this.active) return [0, 0];
    const o = g.odo;
    const here: [number, number] = [o.x, o.z];
    this.info.dist = Math.hypot(this.goal[0] - o.x, this.goal[1] - o.z);
    // Llegado: a menos de `tol`, o cerca (2,5 tol) con el punto muy de lado: con el radio de giro
    // mínimo, acercarse más pediría una maniobra larga que lo deja casi donde está.
    const side = Math.abs(wrap(Math.atan2(-(this.goal[1] - o.z), this.goal[0] - o.x) - o.yaw));
    if (this.info.dist < this.p.tol || (this.info.dist < 2.5 * this.p.tol && side > this.p.turnAt)) {
      this.info.state = 'llegado';
      return [0, 0];
    }
    if (t >= this.nextPlan) {
      this.nextPlan = t + this.p.replan;
      if (!this.radius) this.radius = Navigator.radius(g) + this.p.margin;
      const radius = this.radius;
      const path = plan(g.map, here, this.goal, radius);
      this.info.plans++;
      // Se sigue con el camino de antes mientras esté libre y el nuevo no sea claramente más corto:
      // con un obstáculo simétrico, si no, cambia de lado en cada plan y no llega a girar.
      const rest = this.path.slice(this.nearest(o.x, o.z));
      const keep = rest.length > 1 && (!path || length(path) > length(rest) - 0.3) && clear(g.map, rest.slice(1), radius - 0.1);
      if (!keep) {
        if (!path) {
          this.info.state = 'sin camino';
          return [0, 0];
        }
        this.path = path;
      }
    }
    // El punto del camino a `lookahead` por delante del más cercano.
    const near = this.nearest(o.x, o.z);
    const aim = this.path.slice(near).find((q) => Math.hypot(q[0] - o.x, q[1] - o.z) >= this.p.lookahead) ?? this.goal;
    const err = wrap(Math.atan2(-(aim[1] - o.z), aim[0] - o.x) - o.yaw);
    this.info.err = err;
    // En cuatro ruedas, los giros cerrados vuelcan (con un radio de 16 cm, siempre) y en el sitio
    // apenas gira (las ruedas arrastran): con un error grande gira en un arco de radio `rMin`,
    // despacio. Si el punto queda dentro del círculo de ese arco (daría vueltas a su alrededor sin
    // alcanzarlo), primero se aleja recto, hacia delante si hay sitio y si no hacia atrás. Si delante
    // no hay sitio para el arco, retrocede recto 1,5 s. (Marcha atrás girando, la dirección de las
    // ruedas oscila entre dos soluciones y descarga ruedas: no se usa.)
    if (Math.abs(err) > this.p.turnAt) {
      this.info.state = 'girando';
      // Se mira un punto del camino más lejos (2 radios): el de 40 cm casi siempre cae dentro.
      const far = this.path.slice(near).find((q) => Math.hypot(q[0] - o.x, q[1] - o.z) >= 2 * this.p.rMin) ?? this.goal;
      // En el marco del robot: `a` hacia delante, `b` hacia el lado del giro; el centro del arco está en (0, R).
      const [dx, dz] = [far[0] - o.x, far[1] - o.z];
      const a = dx * Math.cos(o.yaw) - dz * Math.sin(o.yaw);
      const b = Math.abs(dx * Math.sin(o.yaw) + dz * Math.cos(o.yaw));
      const R = this.p.rMin;
      const noRoom = g.info.ahead !== null && g.info.ahead < this.p.room;
      if (!this.inside && Math.hypot(a, b - R) < 0.95 * R) {
        // Recto hacia el lado que lo saca antes del círculo (hacia delante solo si hay sitio).
        const q = Math.sqrt(Math.max(0, (1.05 * R) ** 2 - (b - R) ** 2));
        this.inside = !noRoom && a + q < q - a ? 1 : -1;
      } else if (this.inside && Math.hypot(a, b - R) >= 1.05 * R) this.inside = 0;
      if (this.inside === 1 && noRoom) this.inside = -1;
      // Y al revés: si detrás hay algo, sale hacia delante (antes se quedaba quieto: pedía atrás y el
      // guardián frenaba, para siempre).
      const noRoomBack = g.info.behind !== null && g.info.behind < this.p.room;
      if (this.inside === -1 && noRoomBack && !noRoom) this.inside = 1;
      if (this.inside) return [this.inside * this.p.vTurn, 0];
      if (t >= this.backUntil && noRoom && !noRoomBack) this.backUntil = t + 1.5;
      if (t < this.backUntil) return [-this.p.vTurn, 0];
      return [this.p.vTurn, (Math.sign(err) * this.p.vTurn) / this.p.rMin];
    }
    this.inside = 0;
    this.info.state = 'siguiendo';
    const v = Math.min(this.p.v * Math.cos(err), 0.8 * this.info.dist + 0.03);
    const L = Math.hypot(aim[0] - o.x, aim[1] - o.z);
    // Si el freno lo deja parado mucho rato (algo que no estaba en el plan), se declara bloqueado.
    if (g.info.ahead !== null && g.info.ahead < 0.03) this.stoppedSince ??= t;
    else this.stoppedSince = null;
    if (this.stoppedSince !== null && t - this.stoppedSince > this.p.stuck) {
      this.info.state = 'bloqueado';
      return [0, 0];
    }
    const w = (2 * v * Math.sin(err)) / Math.max(L, 0.05);
    return [v, Math.max(-v / this.p.rMin, Math.min(v / this.p.rMin, w))];
  }
}
