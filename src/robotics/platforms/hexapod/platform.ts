/**
 * Plataforma «Hexápodo G1»: el robot araña de src/robot/ visto a través de los contratos del
 * núcleo. Aquí (y solo aquí) se sabe que el robot tiene seis patas.
 *
 * - `HEXAPOD_SENSORS`: los sensores que lleva, con sus parámetros físicos.
 * - `hexapodFrame`: las lecturas de esos sensores a partir del estado de la simulación. Solo copia
 *   lo que entregan los modelos de sensor (con su ruido y alcance), nunca la verdad del simulador.
 * - `hexapodStatus`: lo que el robot sabe de su locomoción. Los apoyos salen de las órdenes que
 *   ha mandado a los servos y de la fase de la marcha, con su propia cinemática.
 * - `hexapodCapabilities`: lo que puede hacer, con la fuente de cada valor.
 * - `HexapodLocomotion`: el controlador de locomoción que recibe órdenes del núcleo.
 * - `simTruth`: la verdad del simulador, aparte. Solo para evaluar y para la cámara.
 */
import { pSuccess, type SpiderModel } from '../../../robot/ai';
import { BODY, DEFAULT_GAIT, forwardLeg, GAITS, inStance, LEG, MOUNTS, neutralFoot, type GaitMode, type GaitParams } from '../../../robot/spider';
import { IMU_NOISE, TOF, type SpiderSim, type SpiderState } from '../../../robot/world';
import type { Diagnostic, LocomotionCommand, LocomotionController, LocomotionStatus, RobotCapabilities, SensorFrame, SensorSpec, Vec3 } from '../../core/contracts';
import type { NegotiatorConfig } from '../../core/decision/obstacle';

export const HEXAPOD_ID = 'hexapodo-g1';

/** Los sensores del hexápodo, tal como están montados (marco del cuerpo). */
export const HEXAPOD_SENSORS: SensorSpec[] = [
  ...([-1, 1] as const).map((side): SensorSpec => {
    const yaw = (-side * 10 * Math.PI) / 180;
    return {
      id: side < 0 ? 'ojo-izq' : 'ojo-der',
      kind: 'ultrasonic',
      role: side < 0 ? 'obstacle-left' : 'obstacle-right',
      model: 'HC-SR04',
      mount: { position: { x: BODY.length / 2 + 0.006, y: 0.012, z: side * 0.025 }, direction: { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) } },
      fov: (15 * Math.PI) / 180,
      range: { min: 0.02, max: 4 },
      resolution: 0.003,
      rateHz: 10,
      noise: 'eco más cercano en el cono (5 rayos); sin eco fuera de 2–400 cm',
      blindSpots: 'no ve lo que queda por debajo de ≈ 6 cm a menos de 30 cm (cono a 9 cm del suelo)',
    };
  }),
  {
    id: 'laser-suelo',
    kind: 'tof',
    role: 'ground-ahead',
    model: 'VL53L0X',
    mount: { position: { ...TOF.mount }, direction: { x: Math.cos(TOF.pitch), y: Math.sin(TOF.pitch), z: 0 } },
    fov: (25 * Math.PI) / 180,
    range: { min: 0.003, max: TOF.range },
    resolution: 0.001,
    rateHz: 30,
    noise: 'σ = 1,5 mm + 1,5 % de la distancia (un rayo central)',
    blindSpots: 'frente a un obstáculo alto ve su cara, no su tope',
  },
  {
    id: 'imu',
    kind: 'imu',
    role: 'attitude',
    model: 'MPU6050',
    mount: { position: { x: 0, y: 0, z: 0 } },
    rateHz: 100,
    noise: `orientación con ±${((IMU_NOISE * 180) / Math.PI).toFixed(1)}° de ruido en cabeceo y alabeo (salida ya fusionada; la fusión propia llega en la Fase 7)`,
    blindSpots: 'la guiñada deriva: no sirve como brújula',
  },
  // Un microinterruptor en la punta de cada tibia: dice si el pie toca algo.
  ...[0, 1, 2, 3, 4, 5].map(
    (leg): SensorSpec => ({
      id: `pie-${leg}`,
      kind: 'contact',
      role: 'contact',
      model: 'microinterruptor',
      mount: { position: { x: 0, y: 0, z: 0 } },
      rateHz: 240,
      noise: 'ideal: sin rebote ni retardo (se cierra con cualquier contacto con el terreno)',
      blindSpots: 'solo el pie: no detecta golpes en la tibia o el fémur',
    }),
  ),
];

/** Las lecturas de los sensores del hexápodo en un instante (sin la verdad del simulador). */
export function hexapodFrame(s: SpiderState): SensorFrame {
  return {
    t: s.t,
    readings: [
      { kind: 'range', sensor: 'ojo-izq', t: s.t, distance: s.eyes[0].distance },
      { kind: 'range', sensor: 'ojo-der', t: s.t, distance: s.eyes[1].distance },
      { kind: 'range', sensor: 'laser-suelo', t: s.t, distance: s.tof.distance },
      { kind: 'attitude', sensor: 'imu', t: s.t, orientation: s.imu },
      ...s.contacts.map((touching, leg) => ({ kind: 'contact' as const, sensor: `pie-${leg}`, t: s.t, touching })),
    ],
  };
}

/**
 * Pies apoyados según el propio robot: los que el patrón de marcha tiene en su fase de apoyo, en
 * la posición que dan los ángulos mandados.
 */
export function hexapodSupport(phase: number, commands: number[][], gait: GaitParams = DEFAULT_GAIT): Vec3[] {
  const out: Vec3[] = [];
  for (let leg = 0; leg < 6; leg++) {
    if (!inStance(leg, phase, gait)) continue;
    const [c, f, t] = commands[leg];
    out.push(forwardLeg(leg, { coxa: c, femur: f, tibia: t }));
  }
  return out;
}

export function hexapodStatus(s: SpiderState, mode: string): LocomotionStatus {
  return {
    mode,
    support: { points: hexapodSupport(s.phase, s.servos.map((leg) => leg.map((x) => x.command)), s.gait), contactRadius: LEG.footRadius },
    faults: [],
  };
}

/** La verdad del simulador: poses, contactos reales, pieza de debajo, inclinación y par de los servos. Nunca entra en la percepción. */
export function simTruth(s: SpiderState) {
  return { t: s.t, body: s.body, contacts: s.contacts, under: s.under, tilt: s.tilt, flipped: s.flipped, servos: s.servos };
}
export type SimTruth = ReturnType<typeof simTruth>;

/** Mayor alcance de los pies delanteros en reposo (m): hasta dónde pisa por delante del centro. */
const FRONT_REACH = Math.max(...[0, 3].map((leg) => neutralFoot(leg, DEFAULT_GAIT).x));

/**
 * Lo que puede hacer el hexápodo G1, con la fuente de cada valor. Los modos llevan el modelo de
 * éxito aprendido (aiModel.json) y el esfuerzo medido en sus pruebas.
 */
export function hexapodCapabilities(model: SpiderModel): RobotCapabilities {
  const mode = (id: GaitMode, label: string) => ({
    id,
    label,
    bodyHeight: GAITS[id].params.height,
    cruiseSpeed: 0.08,
    success: (h: number) => pSuccess(model.gaits[id], h),
    effort: model.gaits[id].saturation,
  });
  // Anchura que ocupa con los pies en reposo, con 5 cm de margen.
  const half = Math.max(...MOUNTS.map((_, i) => Math.abs(neutralFoot(i, DEFAULT_GAIT).z)));
  return {
    platform: 'Hexápodo G1 (18 × MG90S)',
    maxObstacleHeight: { value: 0.046, source: `pruebas de entrenamiento: «terreno difícil» cruzó hasta 4,6–4,7 cm (${model.trials} pruebas, ${model.trainedAt})` },
    maxSlope: { value: (10 * Math.PI) / 180, source: 'rampa de 10° de la pista: la sube con la marcha normal (spider.test.ts); no se ha probado más' },
    minPassageWidth: { value: 2 * half + 0.05, source: 'anchura de los pies en reposo + 5 cm de margen (geometría)' },
    turnRadius: { value: 0, source: 'gira sobre sí mismo (spider.test.ts)' },
    maxSpeed: { value: 0.08, source: '8 cm/s pedidos dan 7,8–9,3 cm/s en llano (spider.test.ts)' },
    lateral: { value: false, source: 'la marcha lateral llega en la Fase 2' },
    payload: { value: null, source: 'sin medir: los MG90S ya van cerca del límite con el cuerpo alto' },
    selfRighting: { value: false, source: 'no tiene maniobra de recuperación (Fase 2)' },
    power: { value: null, source: 'sin modelo de consumo (Fase 10)' },
    frontReach: { value: Math.round(FRONT_REACH * 100) / 100, source: `pies delanteros en reposo a ${(FRONT_REACH * 100).toFixed(1)} cm del centro (geometría)` },
    modes: [mode('normal', 'normal'), mode('terreno', 'terreno difícil')],
  };
}

/** Configuración del negociador de obstáculos para el hexápodo: la que se entrenó y comparó. */
export function hexapodNegotiatorConfig(caps: RobotCapabilities): NegotiatorConfig {
  return {
    lookAt: 0.03,
    edgeAt: 0.015,
    // Decide 3 cm antes de que lleguen los pies delanteros.
    decideAt: (caps.frontReach.value ?? 0.16) + 0.03,
    settle: 0.4,
    near: 0.25,
    clear: 0.5,
    turnRate: 0.7,
    lookSpeed: 0.03,
    effortWeight: 0.5,
    avoidUtility: 0.4,
    crossedAfter: 0.35,
    flipTilt: Math.PI / 2.5,
  };
}

/** Controlador de locomoción del hexápodo: traduce las órdenes del núcleo a la marcha de la simulación. */
export class HexapodLocomotion implements LocomotionController {
  private mode: string = 'normal';
  private faults: Diagnostic[] = [];
  constructor(
    private sim: SpiderSim,
    private caps: RobotCapabilities,
  ) {}
  capabilities() {
    return this.caps;
  }
  command(cmd: LocomotionCommand) {
    this.faults = [];
    if (cmd.vy !== 0 && !this.caps.lateral.value) this.faults.push({ level: 'aviso', subsystem: 'locomoción', message: 'se pidió desplazamiento lateral y esta plataforma aún no lo tiene: se ignora vy' });
    const known = this.caps.modes.some((m) => m.id === cmd.mode);
    if (!known) this.faults.push({ level: 'aviso', subsystem: 'locomoción', message: `modo desconocido «${cmd.mode}»: se usa «${this.caps.modes[0].id}»` });
    this.mode = known ? cmd.mode : this.caps.modes[0].id;
    this.sim.cmd = { vx: cmd.vx, turn: cmd.turn };
    this.sim.gait = { ...GAITS[this.mode as GaitMode].params };
  }
  /** Sin llamar a sim.state() (no gasta ruido): servos mandados y fase de la marcha. */
  status(): LocomotionStatus {
    return {
      mode: this.mode,
      support: { points: hexapodSupport(this.sim.phase, this.sim.servos.map((leg) => leg.map((x) => x.command)), this.sim.gait), contactRadius: LEG.footRadius },
      faults: this.faults,
    };
  }
}
