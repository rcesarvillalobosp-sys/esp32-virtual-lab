/**
 * Pruebas del núcleo de inteligencia:
 * - no depende de ninguna plataforma ni del motor físico (se comprueba en el código fuente);
 * - funciona con una plataforma que no tiene patas (un vehículo de ruedas de juguete, solo
 *   contratos), como la futura generación 2.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LocomotionStatus, RobotCapabilities, SensorFrame, SensorSpec } from './contracts';
import { chooseMode, ObstacleNegotiator, type NegotiatorConfig } from './decision/obstacle';
import { senseAhead, tiltOf } from './perception/terrainAhead';

const CORE = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
  });
}

/* Un vehículo de ruedas de juguete: un sensor de suelo, dos de obstáculos, un IMU y dos modos. */
const WHEEL_SENSORS: SensorSpec[] = [
  {
    id: 'suelo',
    kind: 'tof',
    role: 'ground-ahead',
    model: 'ToF',
    mount: { position: { x: 0.1, y: 0, z: 0 }, direction: { x: Math.cos(-0.35), y: Math.sin(-0.35), z: 0 } },
    rateHz: 30,
    noise: 'ninguno (prueba)',
  },
  { id: 'izq', kind: 'ultrasonic', role: 'obstacle-left', model: 'US', mount: { position: { x: 0.1, y: 0, z: -0.03 } }, rateHz: 10, noise: 'ninguno (prueba)' },
  { id: 'der', kind: 'ultrasonic', role: 'obstacle-right', model: 'US', mount: { position: { x: 0.1, y: 0, z: 0.03 } }, rateHz: 10, noise: 'ninguno (prueba)' },
  { id: 'imu', kind: 'imu', role: 'attitude', model: 'IMU', mount: { position: { x: 0, y: 0, z: 0 } }, rateHz: 100, noise: 'ninguno (prueba)' },
];
const cap = <T>(value: T) => ({ value, source: 'prueba' });
const WHEEL_CAPS: RobotCapabilities = {
  platform: 'vehículo de ruedas (prueba)',
  maxObstacleHeight: cap(0.03),
  maxSlope: cap(0.3),
  minPassageWidth: cap(0.2),
  turnRadius: cap(0.3),
  maxSpeed: cap(0.5),
  lateral: cap(false),
  payload: cap(null),
  selfRighting: cap(false),
  power: cap(null),
  frontReach: cap(0.12),
  modes: [
    // Ruedas: rápido, solo obstáculos bajos. «Patas» (como un híbrido): lento, más alto.
    { id: 'ruedas', label: 'ruedas', bodyHeight: 0.08, cruiseSpeed: 0.3, success: (h) => (h < 0.02 ? 0.95 : 0.05), effort: 0.05 },
    { id: 'patas', label: 'patas', bodyHeight: 0.15, cruiseSpeed: 0.08, success: (h) => (h < 0.06 ? 0.9 : 0.1), effort: 0.3 },
  ],
};
const CFG: NegotiatorConfig = {
  lookAt: 0.03,
  edgeAt: 0.015,
  decideAt: 0.15,
  settle: 0.4,
  near: 0.25,
  clear: 0.5,
  turnRate: 0.7,
  lookSpeed: 0.05,
  effortWeight: 0.5,
  avoidUtility: 0.4,
  crossedAfter: 0.3,
  flipTilt: Math.PI / 2.5,
};
const LEVEL = { x: 0, y: 0, z: 0, w: 1 };
const STATUS: LocomotionStatus = { mode: 'ruedas', support: { points: [{ x: 0, y: -0.08, z: 0 }], contactRadius: 0.03 }, faults: [] };

describe('núcleo de inteligencia', () => {
  it('no importa nada de una plataforma, del robot araña ni del motor físico', () => {
    const files = sources(CORE);
    expect(files.length).toBeGreaterThan(2);
    for (const f of files) {
      const imports = [...readFileSync(f, 'utf8').matchAll(/from '([^']+)'/g)].map((m) => m[1]);
      for (const i of imports) expect(i, `${f} importa ${i}`).toMatch(/^(\.{1,2}\/(?!.*platforms)(?!.*\/robot\/).*|three)$/);
    }
  });

  it('percibe la altura de un escalón con un vehículo sin patas (solo contratos)', () => {
    // El sensor está 0 m sobre el centro y los apoyos 11 cm por debajo (8 cm + 3 cm de radio).
    // En llano, el rayo a −0,35 rad toca el suelo a 0,11 / sin(0,35) = 0,32 m.
    const flat = 0.11 / Math.sin(0.35);
    const frame = (d: number): SensorFrame => ({
      t: 1,
      readings: [
        { kind: 'range', sensor: 'suelo', t: 1, distance: d },
        { kind: 'attitude', sensor: 'imu', t: 1, orientation: LEVEL },
      ],
    });
    expect(senseAhead(frame(flat), WHEEL_SENSORS, STATUS).height!).toBeCloseTo(0, 6);
    // Un escalón de 4 cm acorta el rayo: toca a 0,07 m por debajo del sensor.
    expect(senseAhead(frame(0.07 / Math.sin(0.35)), WHEEL_SENSORS, STATUS).height!).toBeCloseTo(0.04, 6);
  });

  it('elige el modo por utilidad entre los que declara la plataforma', () => {
    expect(chooseMode(WHEEL_CAPS, 0.01, CFG).choice).toBe('ruedas');
    expect(chooseMode(WHEEL_CAPS, 0.04, CFG).choice).toBe('patas');
    expect(chooseMode(WHEEL_CAPS, 0.09, CFG).choice).toBe('rodear');
  });

  it('el negociador funciona con otra plataforma: gira ante una pared y para si el IMU dice que ha volcado', () => {
    const n = new ObstacleNegotiator(WHEEL_SENSORS, WHEEL_CAPS, CFG);
    const wall: SensorFrame = {
      t: 0,
      readings: [
        { kind: 'range', sensor: 'izq', t: 0, distance: 0.2 },
        { kind: 'range', sensor: 'der', t: 0, distance: 0.6 },
        { kind: 'attitude', sensor: 'imu', t: 0, orientation: LEVEL },
      ],
    };
    const r = n.step(wall, STATUS);
    expect(r.stage).toBe('pared');
    expect(r.command.turn).toBeLessThan(0); // hacia la derecha, el lado libre
    expect(r.command.mode).toBe('ruedas');
    // Volcado: 90° de alabeo.
    const s = Math.SQRT1_2;
    const flipped: SensorFrame = { t: 0.05, readings: [{ kind: 'attitude', sensor: 'imu', t: 0.05, orientation: { x: s, y: 0, z: 0, w: s } }] };
    expect(tiltOf(flipped, WHEEL_SENSORS)!).toBeCloseTo(Math.PI / 2, 5);
    const f = n.step(flipped, STATUS);
    expect(f.stage).toBe('volcado');
    expect(f.command.vx).toBe(0);
  });
});
