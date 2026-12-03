/**
 * Proteo v2, paso D: cuestas. Colina de hormigón (subida de 2 m, meseta de 1 m y bajada igual) y
 * ladera (cuesta de lado).
 *
 * El banco mide con la verdad del simulador; el robot solo recibe `sim.sensors()`. Los umbrales tienen
 * al lado el valor medido.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics, ProteoSim } from './sim';
import { FOUR_SUSP } from './poses';
import { ProteoModes } from './transform';
import { hill, sideSlope, type TerrainPiece } from './terrain';

beforeAll(async () => {
  await initPhysics();
});

/** Fin de la colina de `deg` grados (x donde acaba la bajada). */
const hillEnd = (deg: number) => 0.8 + 2 * 2 * Math.cos((deg * Math.PI) / 180) + 1;

/**
 * Cuatro ruedas; si `trot`, pide trotar a 1 s. Avanza a 0,3 m/s desde 1,2 s; el banco deja de pedir
 * velocidad cuando pasa de `stopAt` (si no, sigue hasta salirse del suelo de la prueba).
 */
function run(terrain: TerrainPiece[], trot: boolean, secs: number, flatUntil = 0.1, stopAt = Infinity) {
  const sim = new ProteoSim({ q: FOUR_SUSP.q, attitude: FOUR_SUSP.attitude, holdUntil: 0.6, terrain });
  sim.holdPose(FOUR_SUSP.q);
  const m = new ProteoModes('cuatro');
  let body: string | null = null, walked = false, maxEst = 0, maxSlopeFlat = 0, flatN = 0, px = 0, crossed = Infinity;
  for (let i = 0; i < secs * 480; i++) {
    const t = i / 480;
    if (trot && t > 1 && !walked) walked = m.toWalk(t, 'trote');
    m.v = t > 1.2 && px < stopAt ? 0.3 : 0;
    m.sense({ t: sim.t, imu: sim.imu }, 1 / 480);
    if (i % 2 === 0) m.control(sim, sim.sensors(), 2 / 480);
    sim.step();
    if (i % 24 === 0) {
      const s = sim.state();
      const bc = s.contacts.find((c) => c.role !== 'rueda');
      if (bc && !body) body = bc.link;
      px = s.truth.base.p.x;
      if (px >= stopAt && crossed === Infinity) crossed = t;
      const q = s.truth.base.q;
      if (m.trot) {
        maxEst = Math.max(maxEst, m.est.tiltError(q));
        // En llano: desde que ha medido las dos diagonales hasta 0,7 m antes de la rampa.
        if (t > 3 && s.truth.base.p.x < flatUntil) {
          maxSlopeFlat = Math.max(maxSlopeFlat, Math.abs(m.trot.slope.x), Math.abs(m.trot.slope.z));
          flatN++;
        }
      }
    }
  }
  const p = sim.state().truth.base.p;
  return { m, body, x: p.x, z: p.z, maxEst, maxSlopeFlat, flatN, crossed };
}

describe('Paso D: cuestas', () => {
  it('trotando cruza una colina de 15° (sube y baja) sin tocar el suelo con el cuerpo', () => {
    const r = run(hill(15), true, 30);
    expect(r.body).toBeNull();
    expect(r.m.stage).toBe('andar');
    // Medido: pasa del final de la bajada.
    expect(r.x).toBeGreaterThan(hillEnd(15));
    // Trotando, la orientación estimada no deriva: medido, 1,4° como mucho (2,2° a 20°).
    expect(r.maxEst).toBeLessThan((2.5 * Math.PI) / 180);
  }, 900_000);

  it('trotando cruza también una de 20°, más despacio', () => {
    const r = run(hill(20), true, 40, 0.1, hillEnd(20) + 0.5);
    console.log('colina de 20° trotando: pasa a los', r.crossed.toFixed(1), 's');
    expect(r.body).toBeNull();
    // Medido: pasa del final a los 24 s. Antes de correr llegaba justo a los 40 s (7,1 m); ahora, al
    // tropezar el plan no sigue corriendo sin el cuerpo.
    expect(r.x).toBeGreaterThan(hillEnd(20));
  }, 900_000);

  it('estima la pendiente con las diagonales: en llano, casi cero', () => {
    const r = run(hill(15, 4), true, 14, 3.3);
    console.log('pendiente en llano', r.maxSlopeFlat.toFixed(3), r.flatN);
    expect(r.flatN).toBeGreaterThan(50);
    // Medido: 0,007 (antes de arreglar el acelerómetro llegaba a 0,06).
    expect(r.maxSlopeFlat).toBeLessThan(0.03);
  }, 900_000);

  it('con ruedas cruza la colina de 20°', () => {
    const r = run(hill(20), false, 30);
    expect(r.body).toBeNull();
    expect(r.m.stage).toBe('cuatro');
    expect(r.x).toBeGreaterThan(hillEnd(20));
  }, 900_000);

  it('trotando por una ladera de 10° sigue de pie', () => {
    const r = run(sideSlope(10), true, 16);
    expect(r.body).toBeNull();
    expect(r.m.stage).toBe('andar');
    // Medido: 3,8 m hacia delante y 1 m ladera abajo.
    expect(r.x).toBeGreaterThan(3);
  }, 900_000);
});
