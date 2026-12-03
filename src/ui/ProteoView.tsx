/**
 * Vista de Proteo, el robot transformable de ruedas y patas, sin cabeza (fases 2–8: mecánica, motores, ruedas,
 * energía, equilibrio de pie, sobre dos ruedas, transformación a cuatro ruedas con suspensión y gateo).
 *
 * Todo lo que se dibuja sale del estado de la simulación (src/proteo/sim.ts): las poses de los
 * 27 cuerpos de Rapier, el par de cada actuador y las fuerzas de contacto. La interfaz solo manda
 * órdenes de postura a los actuadores; no toca el estado físico. Los empujones y la fuerza sostenida
 * son perturbaciones de ensayo (un impulso o una fuerza medidos sobre el torso, como un palo con
 * dinamómetro), no órdenes al robot.
 */
import { Html, Line, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState, type ElementRef } from 'react';
import * as THREE from 'three';
import { ACTUATORS, JOINT, JOINTS, LINK, LINKS, TOTAL_MASS, toWorld, DIM, type JointAngles, type Limb, type Pose, type Q } from '../proteo/model';
import { DT, GRAVITY, initPhysics, ProteoSim, type ProteoState } from '../proteo/sim';
import { CORNERS, CROUCH, FOUR_SUSP, pitchQ, STAND, SUSP_TRAVEL, TWO_WHEELS } from '../proteo/poses';
import { FLAT, hill, ledge, materials, room, sideSlope, stepOn, SURFACES, testTrack, walls, type SurfaceId, type TerrainPiece } from '../proteo/terrain';
import { Navigator, type NavState } from '../proteo/nav';
import { decide, LIMIT, MIN_CELLS, MODE_LABEL, perceive, PRIORITIES, type Decision, type Mode, type Priority } from '../proteo/ai';
import { BRAIN, DATA } from '../proteo/aibrain';
import { MATERIAL_IDS, MATERIALS, type Material } from '../proteo/ground';
import { CAMERAS, Guard } from '../proteo/perception';
import { WheelDrive } from '../proteo/wheels';
import { BalanceController, type BalanceInfo } from '../proteo/balance';
import { TwoWheelBalance, type TwoWheelMode } from '../proteo/twowheels';
import { ProteoModes, type Stage } from '../proteo/transform';
import type { CrawlPhase } from '../proteo/crawl';
import type { JumpPhase } from '../proteo/jump';
import { ROUTINES, type Routine } from '../proteo/recovery';
import { BATTERY, T_DERATE } from '../proteo/power';
import { convexHull, stabilityMargin } from '../robotics/core/locomotion/stability';
import { useProteoView } from '../robot/viewStore';

/* ───────────── Posturas y situación ───────────── */

type Situation = 'banco' | 'suelo' | 'pista' | 'escalon' | 'colina' | 'ladera' | 'caida' | 'tumbado' | 'borde' | 'paredes' | 'materiales' | 'sala' | 'ia';
const LEDGE = ledge();
const HILL = hill(15);
const SIDE_SLOPE = sideSlope(10);
const WALLS = walls();
const MATERIAL_STRIPES = materials();
const ROOM = room();
/** Fase 13: rutas de prueba en la sala (marco del mapa: desde donde empezó, x hacia delante). */
const ROUTES = {
  caja: [[2.4, 0]] as [number, number][],
  vueltas: Array.from({ length: 16 }, (_, i): [number, number] => [-0.2 + 1.2 * Math.sin(((i + 1) * Math.PI) / 4), -1.25 + 1.2 * Math.cos(((i + 1) * Math.PI) / 4)]),
};
/** Situaciones con las cámaras de profundidad encendidas (cuestan rayos). */
const SEEING: Situation[] = ['borde', 'paredes', 'materiales', 'sala', 'ia'];
/** Situaciones sobre la plataforma de 60 cm. */
const HIGH: Situation[] = ['borde', 'materiales'];
const TRACK = testTrack();
/** Escalón de 4 cm a 15 cm por delante del torso, todo a lo ancho: las ruedas no lo suben; a cuatro patas, sí. */
const STEP_TERRAIN: TerrainPiece[] = [
  ...FLAT,
  { name: 'Escalón de 4 cm', pos: { x: 1.15, y: 0.02, z: 0 }, half: { x: 1, y: 0.02, z: 1 }, surface: 'hormigon' },
];
const SUPINE = (() => {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
  return { x: q.x, y: q.y, z: q.z, w: q.w };
})();
const terrainOf = (s: Situation) => (s === 'pista' ? TRACK : s === 'escalon' ? STEP_TERRAIN : s === 'colina' ? HILL : s === 'ladera' ? SIDE_SLOPE : s === 'borde' ? LEDGE : s === 'paredes' ? WALLS : s === 'materiales' ? MATERIAL_STRIPES : s === 'sala' ? ROOM : null);
/** Velocidades del teclado en cuatro ruedas. */
const KEY_V = 1.2,
  KEY_TURN = 0.8;
type Posture = 'pie' | 'agachado' | 'dos' | 'cuatro' | 'brazos' | 'molino';
/** Velocidades del teclado sobre dos ruedas. */
const KEY_V2 = 1,
  KEY_TURN2 = 1.2;

const POSTURES: Record<Posture, { label: string; q: JointAngles; attitude?: Q; rigOnly?: boolean; note: string }> = {
  pie: { label: 'De pie', q: STAND, note: 'Recto sobre las dos zapatas (pies planos de 16 cm).' },
  agachado: { label: 'Agachado', q: CROUCH, note: 'Rodillas a −69°; cadera y zapata compensan para que el torso siga recto y los pies planos.' },
  dos: {
    label: 'Dos ruedas',
    q: TWO_WHEELS,
    attitude: pitchQ(-0.03),
    note: 'Zapatas giradas 180° (arriba): apoya solo en las ruedas de los pies. Es un péndulo invertido: sin control se cae.',
  },
  cuatro: {
    label: 'Cuatro ruedas',
    q: FOUR_SUSP.q,
    attitude: FOUR_SUSP.attitude,
    note: 'Torso echado 75° hacia delante, codos algo doblados (recorrido de suspensión), zapatas guardadas arriba: apoyan las cuatro ruedas.',
  },
  brazos: { label: 'Brazos arriba', q: { 'hombro-cabeceo-izq': Math.PI, 'hombro-cabeceo-der': Math.PI, 'codo-izq': 0.4, 'codo-der': 0.4 }, note: 'Hombros a 180°: los brazos suben por delante.' },
  molino: {
    label: 'Hombros girando',
    q: STAND,
    rigOnly: true,
    note: 'Los hombros giran sin parar a 4 rad/s (rotación continua con anillo rozante). El encoder cuenta las vueltas.',
  },
};

const LIMBS: [Limb, string][] = [
  ['pierna-izq', 'Pierna izquierda'],
  ['pierna-der', 'Pierna derecha'],
  ['brazo-izq', 'Brazo izquierdo'],
  ['brazo-der', 'Brazo derecho'],
];

const deg = (r: number) => (r * 180) / Math.PI;
const fmt = (x: number, d = 0) => x.toFixed(d).replace('.', ',');

/** Color de carga de un motor: verde dentro de su par continuo, ámbar por encima, rojo si está recortado. */
function loadColor(tau: number, cls: keyof typeof ACTUATORS, saturated: boolean) {
  if (saturated) return '#c3352a';
  return Math.abs(tau) > ACTUATORS[cls].continuous ? '#a8680a' : '#127d43';
}

interface Shared {
  sim: ProteoSim | null;
  state: ProteoState | null;
  /** Tiempo simulado / tiempo real (último segundo). */
  speed: number;
  posture: Posture;
  /** Control de las ruedas (solo en cuatro ruedas, en el suelo). */
  drive: WheelDrive | null;
  keys: Set<string>;
  /** Potencia media de los últimos segundos (W), para estimar la autonomía. */
  avgPower: number;
  /** Control de equilibrio (de pie, en el suelo). */
  balance: BalanceController | null;
  /** Equilibrio sobre dos ruedas (en el suelo; el de `modes` mientras lo usa). */
  two: TwoWheelBalance | null;
  /** Modos sobre ruedas y transformación (Fase 6): en el suelo, en «Dos ruedas» y «Cuatro ruedas». */
  modes: ProteoModes | null;
  /** Fuerza sostenida de ensayo sobre el torso (N, + hacia delante) y cuándo empezó (crece en 1 s). */
  force: number;
  forceT0: number;
  /** Dónde empezó el torso (verdad): solo para dibujar el mapa, que está en el marco de la odometría. */
  origin: { x: number; y: number; z: number };
  /** Puntos que faltan de la ruta (Fase 13): al llegar a uno, la navegación va al siguiente. */
  route: [number, number][];
  /** Fase 14: la última decisión de la IA y el cruce en marcha. */
  ai: { decision: Decision | null; run: { mode: Mode; t0: number; d0: number; until: number } | null; note: string };
}

/** Posturas sobre las zapatas (con control de equilibrio en el suelo). */
const BIPED: Posture[] = ['pie', 'agachado', 'brazos'];
const IMPULSES = [2, 3, 3.5, 4, 6];
const IMPULSES2 = [5, 10, 15, 20, 25];
const FORCES = [5, 10, 15, 20];

/** Se carga aparte (React.lazy en App.tsx) solo al abrirla. */
export default function ProteoView() {
  const close = useProteoView((s) => s.setOpen);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [situation, setSituation] = useState<Situation>('banco');
  const [posture, setPosture] = useState<Posture>('pie');
  const [paused, setPaused] = useState(false);
  const [version, setVersion] = useState(0);
  const shared = useRef<Shared>({ sim: null, state: null, speed: 1, posture: 'pie', drive: null, keys: new Set(), avgPower: 0, balance: null, two: null, modes: null, force: 0, forceT0: 0, origin: { x: 0, y: 0, z: 0 }, route: [], ai: { decision: null, run: null, note: '' } });
  const [twoMode, setTwoMode] = useState<TwoWheelMode>('lqr');
  const [tcs, setTcs] = useState(true);
  const [balanceOn, setBalanceOn] = useState(true);
  const [impulse, setImpulse] = useState(3);
  const [forceN, setForceN] = useState(10);
  const [forceOn, setForceOn] = useState(false);
  const [steering, setSteering] = useState(true);
  const [suspOn, setSuspOn] = useState(true);
  /** Extremidad que se levanta para rodar sobre tres ruedas (índice de `CORNERS`). */
  const [limb, setLimb] = useState(0);
  const [guardOn, setGuardOn] = useState(true);
  const [memOn, setMemOn] = useState(true);
  const [terrainOn, setTerrainOn] = useState(true);
  const [slamOn, setSlamOn] = useState(true);
  const [aiH, setAiH] = useState(3);
  const [aiSurf, setAiSurf] = useState<SurfaceId>('hormigon');
  const [prio, setPrio] = useState<Priority>('equilibrada');
  const terrainHere = situation === 'ia' ? stepOn(aiH / 100, aiSurf) : terrainOf(situation);
  const [, tick] = useState(0);

  useEffect(() => {
    initPhysics().then(
      () => setReady(true),
      (e) => setError(String(e)),
    );
  }, []);

  // En el banco, la postura cambia en vivo. En el suelo, las posturas sobre las zapatas también
  // (con el control de equilibrio). Sobre ruedas, el robot pasa de dos a cuatro ruedas y vuelve con la
  // física (botón «Transformar»); elegir la otra postura de ruedas empieza de nuevo.
  const biped = situation === 'suelo' && BIPED.includes(posture);
  const wheeled = situation !== 'banco' && (posture === 'dos' || posture === 'cuatro');
  const modes = wheeled ? shared.current.modes : null;
  const stage: Stage | null = modes ? modes.stage : null;
  const two = stage === 'dos' || stage === 'plegar' || stage === 'levantar' || stage === 'caido';
  const four = stage === 'cuatro' || stage === 'apoyar' || stage === 'recoger';
  const impulses = two ? IMPULSES2 : IMPULSES;
  const spawnKey = situation !== 'banco' ? (BIPED.includes(posture) ? 'zapatas' : posture) : '';
  useEffect(() => {
    if (!ready) return;
    const p = POSTURES[posture];
    const onWheels = situation !== 'banco' && (posture === 'dos' || posture === 'cuatro');
    const sim = new ProteoSim(situation === 'banco' ? { rig: 1.0 } : { q: p.q, attitude: p.attitude, terrain: terrainHere ?? FLAT, holdUntil: onWheels && situation !== 'tumbado' ? 0.6 : undefined, ground: situation === 'caida' ? 0.4 : HIGH.includes(situation) ? 0.6 : 0, cameras: SEEING.includes(situation), ...(situation === 'tumbado' ? { q: {}, attitude: SUPINE } : {}) });
    shared.current.sim = sim;
    {
      const p0 = sim.state().truth.base.p;
      shared.current.origin = { x: p0.x, y: HIGH.includes(situation) ? 0.6 : 0, z: p0.z };
    }
    shared.current.state = sim.state();
    // Tumbado: encendido en el suelo con las juntas rectas (mandar ya la postura de cuatro ruedas
    // saturaría todos los motores a la vez y la batería cortaría).
    if (situation === 'tumbado') sim.holdPose({});
    else applyPosture(sim, posture);
    shared.current.posture = posture;
    shared.current.avgPower = 0;
    shared.current.drive = null;
    shared.current.force = 0;
    setForceOn(false);
    if (situation === 'suelo' && BIPED.includes(posture)) {
      const b = new BalanceController();
      b.setPosture(p.q, 0.01);
      b.enabled = balanceOn;
      shared.current.balance = b;
    } else shared.current.balance = null;
    if (onWheels) {
      // Arranca en su soporte 0,6 s: la IMU calibra el giróscopo con el robot quieto, como en uno real.
      const m = new ProteoModes(situation === 'tumbado' ? 'caido' : posture === 'dos' ? 'dos' : 'cuatro', twoMode);
      if (m.two) m.two.enabled = balanceOn;
      m.susp.enabled = suspOn;
      if (SEEING.includes(situation)) m.guard = guardOn ? withSlam(new Guard(memOn, terrainOn), slamOn) : null;
      if (situation === 'sala') m.nav = new Navigator();
      shared.current.route = [];
      shared.current.ai = { decision: null, run: null, note: '' };
      shared.current.modes = m;
      shared.current.two = m.two;
      shared.current.drive = posture === 'cuatro' ? m.drive : null;
      setImpulse(posture === 'dos' ? 10 : 3);
    } else {
      shared.current.modes = null;
      shared.current.two = null;
      setImpulse((v) => (IMPULSES.includes(v) ? v : 3));
    }
    return () => {
      shared.current.sim = null;
      shared.current.drive = null;
      shared.current.balance = null;
      shared.current.two = null;
      shared.current.modes = null;
      sim.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, situation, spawnKey, version, situation === 'ia' ? `${aiH}${aiSurf}` : '']);

  useEffect(() => {
    const sim = shared.current.sim;
    const b = shared.current.balance;
    if (sim && situation === 'banco') applyPosture(sim, posture);
    else if (sim && b && BIPED.includes(posture) && shared.current.posture !== posture) {
      // Cambio de postura en vivo: con equilibrio, en 1,2 s; sin él, cada junta va directa a su ángulo.
      b.setPosture(POSTURES[posture].q, 1.2);
      b.safeTriggered = false;
      if (!b.enabled) sim.holdPose(POSTURES[posture].q);
    }
    shared.current.posture = posture;
  }, [posture, situation]);

  // Encender o apagar el equilibrio: apagado, cada junta sujeta la postura con su lazo de posición.
  useEffect(() => {
    if (shared.current.two) shared.current.two.enabled = balanceOn;
    const b = shared.current.balance;
    const sim = shared.current.sim;
    if (!b || !sim) return;
    b.enabled = balanceOn;
    if (!balanceOn) sim.holdPose(POSTURES[shared.current.posture].q);
  }, [balanceOn]);

  // LQR o PID: se cambia en vivo (los dos leen los mismos sensores).
  useEffect(() => {
    if (shared.current.two) shared.current.two.mode = twoMode;
    if (shared.current.modes) shared.current.modes.balanceMode = twoMode;
  }, [twoMode]);

  useEffect(() => {
    if (shared.current.modes) shared.current.modes.susp.enabled = suspOn;
  }, [suspOn]);
  useEffect(() => {
    const m = shared.current.modes;
    if (m && SEEING.includes(situation)) m.guard = guardOn ? withSlam(new Guard(memOn, terrainOn), slamOn) : null;
    m?.nav?.stop();
    shared.current.route = [];
  }, [guardOn, memOn, terrainOn, slamOn, situation]);

  /**
   * Fase 14: la IA mide lo que tiene delante, elige el modo y cruza. Para cruzar quita el freno por
   * cámaras (vería el escalón como obstáculo); el mapa y la odometría siguen.
   */
  const aiCross = () => {
    const m = shared.current.modes;
    const sim = shared.current.sim;
    const g = m?.guard;
    if (!m || !sim || !g || m.stage !== 'cuatro') return;
    const d = decide(BRAIN, perceive(g), prio);
    const ai = shared.current.ai;
    ai.decision = d;
    if (!d.choice) {
      ai.note = d.blind ? `No decide: solo ha visto ${d.features.cells} celdas del pasillo (hacen falta ${MIN_CELLS}). Espera a que las cámaras lo vean.` : 'No cruza: ningún modo llega a la probabilidad mínima de esta prioridad.';
      return tick((k) => k + 1);
    }
    const o = d.options.find((q) => q.mode === d.choice)!;
    if (d.choice === 'andar' && !m.toWalk(sim.t)) return void (ai.note = m.info.note);
    g.brake = false;
    // En cuatro ruedas, hasta avanzar 1 m (odometría); a cuatro patas la odometría no avanza: el tiempo que predice, más un 30 %.
    ai.run = { mode: d.choice, t0: sim.t, d0: g.odo.dist, until: sim.t + (d.choice === 'cuatro' ? LIMIT.cuatro : Math.min(LIMIT.andar, 6 + 1.3 * o.time)) };
    ai.note = `Cruzando ${MODE_LABEL[d.choice].toLowerCase()}…`;
    tick((k) => k + 1);
  };

  /** Fase 13: da una ruta a la navegación (puntos en el marco del mapa). */
  const goRoute = (pts: [number, number][]) => {
    const nav = shared.current.modes?.nav;
    if (!nav || !pts.length) return;
    shared.current.route = pts.slice(1);
    nav.go(...pts[0]);
  };

  /** Pide la transformación (el robot decide si puede: tiene que estar parado). */
  const transform = () => {
    const m = shared.current.modes;
    const sim = shared.current.sim;
    if (!m || !sim) return;
    if (m.stage === 'dos') m.toFour(sim.t);
    else if (m.stage === 'cuatro') m.toTwo(sim.t);
    tick((k) => k + 1);
  };

  /** Pide andar a cuatro patas o volver a rodar (el robot decide si puede). */
  const walk = () => {
    const m = shared.current.modes;
    const sim = shared.current.sim;
    if (!m || !sim) return;
    if (m.stage === 'cuatro') m.toWalk(sim.t);
    else if (m.stage === 'andar') m.toWheels();
    tick((k) => k + 1);
  };

  /** Vuelca el robot de lado: un golpe de 75 N·s en el torso (perturbación del banco de ensayo). */
  const knockOver = () => {
    const sim = shared.current.sim;
    const st = shared.current.state;
    if (!sim || !st) return;
    const q = st.truth.base.q;
    const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)).setY(0).normalize();
    sim.push('torso', { x: -fwd.z * 75, y: 12, z: fwd.x * 75 });
  };

  /** Pide levantarse (si se rindió o se apagó levantarse solo). */
  const getUp = () => {
    const m = shared.current.modes;
    const sim = shared.current.sim;
    if (m && sim) m.toRecover(sim.t);
    tick((k) => k + 1);
  };

  /** Levanta una extremidad y sigue rodando sobre tres ruedas, o la baja (también en marcha). */
  const lift = () => {
    const m = shared.current.modes;
    const sim = shared.current.sim;
    if (!m || !sim) return;
    if (m.stage === 'cuatro') m.toThree(sim.t, limb);
    else if (m.stage === 'tres') m.toFourFromThree(sim.t);
    tick((k) => k + 1);
  };

  /** Pide un salto en el sitio (el robot lo rechaza si calibra o está en marcha). */
  const jump = () => {
    const m = shared.current.modes;
    const sim = shared.current.sim;
    if (m && sim) m.toJump(sim.t);
    tick((k) => k + 1);
  };

  useEffect(() => {
    const sim = shared.current.sim;
    if (!sim) return;
    shared.current.force = forceOn ? forceN : 0;
    shared.current.forceT0 = sim.t;
    if (!forceOn) sim.setExternalForce('torso', null);
  }, [forceOn, forceN]);

  const pushNow = (dir: 'delante' | 'detras' | 'lado') => {
    const sim = shared.current.sim;
    if (!sim) return;
    const st = shared.current.state;
    // En la dirección del robot (su guiñada en el mundo; la perturbación es del banco de ensayo).
    const q = st ? st.truth.base.q : { x: 0, y: 0, z: 0, w: 1 };
    const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)).setY(0).normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const v = dir === 'lado' ? right : fwd.multiplyScalar(dir === 'delante' ? 1 : -1);
    v.multiplyScalar(impulse);
    sim.push('torso', { x: v.x, y: 0, z: v.z });
  };

  useEffect(() => {
    const d = shared.current.drive;
    if (d) {
      d.tcs = tcs;
      d.steering = steering;
    }
  });

  useEffect(() => {
    const id = setInterval(() => tick((k) => k + 1), 150);
    const keys = shared.current.keys;
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return close(false);
      const k = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 'a', 's', 'd', ' '].includes(k)) {
        keys.add(k);
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      clearInterval(id);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [close]);

  const s = shared.current.state;
  return (
    <div className="fixed inset-0 z-50 flex bg-ink/30 p-3" role="dialog" aria-modal="true" aria-label="Proteo">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-seam-strong bg-panel shadow-xl">
        <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-seam px-4 py-2.5">
          <h2 className="mr-2 text-[15px] font-semibold">Proteo: robot transformable de ruedas y patas, sin cabeza</h2>
          <span className="rounded bg-amber-soft px-1.5 py-0.5 text-[11.5px] text-amber">Proteo v2: rueda sobre tres ruedas</span>
          <label className="flex items-center gap-1.5 text-[12.5px] text-ink-dim">
            Situación
            <select className="rounded border border-seam-strong bg-raised px-1 py-0.5 text-ink" value={situation} onChange={(e) => {
                const v = e.target.value as Situation;
                if (v !== 'banco' && POSTURES[posture].rigOnly) setPosture('pie');
                if (v === 'pista' || v === 'escalon' || v === 'colina' || v === 'ladera' || v === 'caida' || v === 'tumbado' || SEEING.includes(v)) setPosture('cuatro');
                setSituation(v);
              }}>
              <option value="banco">Colgado en el banco</option>
              <option value="suelo">En el suelo (hormigón)</option>
              <option value="pista">Pista de pruebas (hielo, mojado, rampa)</option>
              <option value="escalon">Escalón de 4 cm (en cuatro ruedas)</option>
              <option value="colina">Colina de 15°: sube y baja (en cuatro ruedas; mejor trotando)</option>
              <option value="ladera">Ladera de 10°, de lado (en cuatro ruedas)</option>
              <option value="caida">Soltado a 40 cm del suelo (en cuatro ruedas)</option>
              <option value="tumbado">Tumbado boca arriba (se levanta solo)</option>
              <option value="borde">Plataforma de 60 cm con borde (cámaras)</option>
              <option value="paredes">Pared delante y caja detrás (cámaras)</option>
              <option value="materiales">Franjas de cinco materiales hasta un borde (cámaras)</option>
              <option value="sala">Sala de 6 × 6 m con dos cajas: ir a un punto (cámaras)</option>
              <option value="ia">Escalón delante: la IA elige cómo cruzarlo (cámaras)</option>
            </select>
          </label>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Postura">
            {(Object.keys(POSTURES) as Posture[])
              .filter((k) => situation === 'banco' || !POSTURES[k].rigOnly)
              .map((k) => (
                <button key={k} className={`key ${posture === k ? 'bg-probe-soft text-probe' : ''}`} aria-pressed={posture === k} onClick={() => setPosture(k)}>
                  {POSTURES[k].label}
                </button>
              ))}
          </div>
          {modes && (
            <div className="flex items-center gap-2 text-[12.5px] text-ink-dim">
              <button
                className="key bg-probe-soft text-probe disabled:opacity-50"
                disabled={!(stage === 'dos' || stage === 'cuatro')}
                onClick={transform}
                title="Con la física: se pliega, apoya los brazos y pasa el peso a cuatro ruedas (o al revés). Tiene que estar parado."
              >
                {stage === 'dos' ? 'Transformar a cuatro ruedas' : stage === 'cuatro' || stage === 'tres' ? 'Transformar a dos ruedas' : stage === 'caido' ? 'Caído' : 'Transformando…'}
              </button>
              <button
                className="key bg-probe-soft text-probe disabled:opacity-50"
                disabled={!(stage === 'cuatro' || stage === 'andar')}
                onClick={walk}
                title="Gateo: una pata cada vez, con el centro de masa dentro del triángulo de las otras tres. Trote: por parejas en diagonal, hasta 0,8 m/s, con el paso más rápido cuanto más corre; se cambia de ruedas a trote y al revés en marcha, también a 0,8 m/s. El gateo tiene que empezar parado. Con ↑ avanza."
              >
                {stage === 'andar' ? 'Volver a rodar' : 'Andar a cuatro patas'}
              </button>
              <label className="flex items-center gap-1" title="Marcha a cuatro patas. Se elige antes de empezar a andar.">
                Marcha
                <select className="rounded border border-seam-strong bg-raised px-1 py-0.5 text-ink disabled:opacity-50" disabled={stage === 'andar'} value={modes.gait} onChange={(e) => {
                    modes.gait = e.target.value as 'gateo' | 'trote';
                    tick((k) => k + 1);
                  }}>
                  <option value="gateo">gateo (escalones)</option>
                  <option value="trote">trote (rápido, llano)</option>
                </select>
              </label>
              <button
                className="key bg-probe-soft text-probe disabled:opacity-50"
                disabled={stage !== 'cuatro'}
                onClick={jump}
                title="Se agacha 8 cm y empuja con las cuatro extremidades a la vez; despegue y aterrizaje los deciden las células de carga. Tiene que estar parado."
              >
                {stage === 'saltar' ? 'Saltando…' : 'Saltar'}
              </button>
              <button
                className="key bg-probe-soft text-probe disabled:opacity-50"
                disabled={!(stage === 'cuatro' || (stage === 'tres' && !modes.three?.steps.length))}
                onClick={lift}
                title="Rueda sobre las otras tres, también en marcha (si va a más de 0,5 m/s, primero frena hasta ahí). Antes recoloca con un paso cada rueda que lo necesite para que el centro de masa quede dentro del triángulo. Con una mano arriba, hasta 0,8 m/s; con un pie, hasta 1 m/s."
              >
                {stage === 'tres' ? (modes.three?.steps.length ? 'Cambiando…' : 'Bajarla') : 'Levantar'}
              </button>
              <select className="rounded border border-seam-strong bg-raised px-1 py-0.5 text-ink disabled:opacity-50" disabled={stage === 'tres'} value={limb} onChange={(e) => setLimb(Number(e.target.value))} title="Extremidad que se levanta">
                {CORNER_NAME.map((n, i) => (
                  <option key={n} value={i}>
                    {n.toLowerCase()}
                  </option>
                ))}
              </select>
              <button className="key disabled:opacity-50" disabled={stage !== 'cuatro' && stage !== 'andar' && stage !== 'tres'} onClick={knockOver} title="Golpe lateral de 75 N·s en el torso: lo vuelca. Lo nota con la IMU y se levanta solo.">
                Volcar
              </button>
              {stage === 'caido' && (
                <button className="key bg-probe-soft text-probe" onClick={getUp} title="Rutinas según cómo esté tumbado (IMU), hasta quedar en cuatro ruedas">
                  Levantarse
                </button>
              )}
              <label className="flex items-center gap-1.5" title="Nivela el cuerpo y reparte la carga entre las cuatro ruedas (±3 cm por esquina)">
                <input type="checkbox" checked={suspOn} onChange={(e) => setSuspOn(e.target.checked)} /> Suspensión activa
              </label>
              {SEEING.includes(situation) && (
                <label className="flex items-center gap-1.5" title="Limita la velocidad al espacio libre que ven las cámaras: para antes de bordes y obstáculos">
                  <input type="checkbox" checked={guardOn} onChange={(e) => setGuardOn(e.target.checked)} /> Freno por cámaras
                </label>
              )}
              {SEEING.includes(situation) && guardOn && (
                <label className="flex items-center gap-1.5" title="Acumula lo que ve en un mapa con la odometría y frena también por lo que ya no ve">
                  <input type="checkbox" checked={memOn} onChange={(e) => setMemOn(e.target.checked)} /> Memoria (mapa)
                </label>
              )}
              {SEEING.includes(situation) && guardOn && memOn && (
                <label className="flex items-center gap-1.5" title="Reconoce el material del suelo por el color y adapta la aceleración y la frenada a su agarre">
                  <input type="checkbox" checked={terrainOn} onChange={(e) => setTerrainOn(e.target.checked)} /> Reconocer el suelo
                </label>
              )}
              {SEEING.includes(situation) && guardOn && memOn && (
                <label className="flex items-center gap-1.5" title="Encaja cada nube con lo que ya tiene el mapa y corrige la odometría (empieza de cero al cambiarlo)">
                  <input type="checkbox" checked={slamOn} onChange={(e) => setSlamOn(e.target.checked)} /> SLAM
                </label>
              )}
            </div>
          )}
          {situation === 'ia' && (
            <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-dim">
              <label className="flex items-center gap-1">
                Escalón
                <select className="rounded border border-seam-strong bg-raised px-1 text-ink" value={aiH} onChange={(e) => setAiH(Number(e.target.value))}>
                  {[0, 1, 2, 3, 4, 5, 6].map((h) => (
                    <option key={h} value={h}>
                      {h} cm
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1">
                Suelo
                <select className="rounded border border-seam-strong bg-raised px-1 text-ink" value={aiSurf} onChange={(e) => setAiSurf(e.target.value as SurfaceId)}>
                  {(Object.keys(SURFACES) as SurfaceId[]).map((k) => (
                    <option key={k} value={k}>
                      {SURFACES[k].label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1" title="Cuánto pesan la energía y el riesgo frente al tiempo, y la probabilidad mínima para intentarlo">
                Prioridad
                <select className="rounded border border-seam-strong bg-raised px-1 text-ink" value={prio} onChange={(e) => setPrio(e.target.value as Priority)}>
                  {(Object.keys(PRIORITIES) as Priority[]).map((k) => (
                    <option key={k} value={k}>
                      {PRIORITIES[k].label}
                    </option>
                  ))}
                </select>
              </label>
              <button className="key bg-probe-soft text-probe disabled:opacity-50" disabled={stage !== 'cuatro' || !guardOn || !memOn} onClick={aiCross}>
                Decidir y cruzar
              </button>
            </div>
          )}
          {situation === 'sala' && stage === 'cuatro' && guardOn && memOn && (
            <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-dim">
              <span className="font-semibold text-ink">Ir a</span>
              <button className="key" onClick={() => goRoute(ROUTES.caja)} title="Un punto a 2,4 m, detrás de la caja de chapa: al empezar no sabe qué hay detrás">
                Detrás de la caja
              </button>
              <button className="key" onClick={() => goRoute(ROUTES.vueltas)} title="Dos vueltas a un círculo de 1,2 m de radio, en 16 puntos: compara la odometría con y sin SLAM">
                Dos vueltas
              </button>
              <button className="key" onClick={() => { shared.current.route = []; shared.current.modes?.nav?.stop(); }}>
                Parar
              </button>
              <span>o haz clic en el suelo. Las teclas toman el mando.</span>
            </div>
          )}
          {four && (
            <div className="flex items-center gap-3 text-[12.5px] text-ink-dim">
              <label className="flex items-center gap-1.5" title="Baja el par de la rueda que desliza">
                <input type="checkbox" checked={tcs} onChange={(e) => setTcs(e.target.checked)} /> Control de tracción
              </label>
              <label className="flex items-center gap-1.5" title="Orienta las ruedas con la rotación humeral y el alabeo de cadera; si no, gira derrapando">
                <input type="checkbox" checked={steering} onChange={(e) => setSteering(e.target.checked)} /> Orientar ruedas
              </label>
            </div>
          )}
          {two && (
            <div className="flex items-center gap-1 text-[12.5px] text-ink-dim" role="group" aria-label="Controlador de equilibrio sobre ruedas">
              Controlador
              {(['lqr', 'pid'] as const).map((m) => (
                <button key={m} className={`key ${twoMode === m ? 'bg-probe-soft text-probe' : ''}`} aria-pressed={twoMode === m} onClick={() => setTwoMode(m)}
                  title={m === 'lqr' ? 'Realimentación de estado óptima (Riccati) del péndulo linealizado' : 'Cascada: velocidad → inclinación pedida → par'}>
                  {m.toUpperCase()}
                </button>
              ))}
            </div>
          )}
          {(biped || two) && (
            <label className="flex items-center gap-1.5 text-[12.5px] text-ink-dim" title="Apagado, cada junta solo sujeta su ángulo (para comparar)">
              <input type="checkbox" checked={balanceOn} onChange={(e) => setBalanceOn(e.target.checked)} /> Control de equilibrio
            </label>
          )}
          <div className="ml-auto flex gap-2">
            <button className="key" onClick={() => setVersion((v) => v + 1)}>
              Reiniciar
            </button>
            <button className="key" onClick={() => setPaused((x) => !x)}>
              {paused ? 'Seguir' : 'Pausar'}
            </button>
            <button className="key" onClick={() => close(false)}>
              Cerrar
            </button>
          </div>
        </header>
        <div className="flex min-h-0 flex-1">
          <div className="relative min-w-0 flex-1 bg-raised-2">
            {error && <p className="p-4 text-fault">No se pudo cargar el motor de física: {error}</p>}
            {!ready && !error && <p className="p-4 text-ink-dim">Cargando el motor de física…</p>}
            {ready && (
              <Canvas key={situation} shadows camera={{ position: situation === 'banco' ? [1.5, 1.3, 1.9] : [1.3, 0.95, 1.6], fov: 38, near: 0.02, far: 60 }} dpr={[1, 2]}>
                <Scene shared={shared} paused={paused} rig={situation === 'banco'} terrain={terrainHere} />
              </Canvas>
            )}
            {(biped || two) && (
              <div className="absolute left-2 top-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded bg-raised-2/95 px-2 py-1.5 text-[12px] text-ink-dim">
                <span className="font-semibold text-ink">Ensayo</span>
                <label className="flex items-center gap-1">
                  Empujón
                  <select className="rounded border border-seam-strong bg-raised px-1 text-ink" value={impulse} onChange={(e) => setImpulse(Number(e.target.value))}>
                    {impulses.map((v) => (
                      <option key={v} value={v}>
                        {fmt(v, v % 1 ? 1 : 0)} N·s
                      </option>
                    ))}
                  </select>
                </label>
                <button className="key" onClick={() => pushNow('detras')}>
                  Hacia atrás
                </button>
                <button className="key" onClick={() => pushNow('delante')}>
                  Hacia delante
                </button>
                <button className="key" onClick={() => pushNow('lado')}>
                  De lado
                </button>
                <label className="flex items-center gap-1" title="Fuerza horizontal sobre el torso, hacia delante; crece en 1 s y se mantiene">
                  <input type="checkbox" checked={forceOn} onChange={(e) => setForceOn(e.target.checked)} /> Fuerza sostenida
                  <select className="rounded border border-seam-strong bg-raised px-1 text-ink" value={forceN} onChange={(e) => setForceN(Number(e.target.value))}>
                    {FORCES.map((v) => (
                      <option key={v} value={v}>
                        {v} N
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            {stage === 'dos' && (
              <p className="pointer-events-none absolute left-2 top-12 rounded bg-raised-2/90 px-2 py-1 text-[11.5px] text-ink-dim">
                Conducir: <b>W/S</b> o flechas (hasta {fmt(KEY_V2, 0)} m/s) · <b>A/D</b> (giro) · sin teclas: frena y se queda en su sitio
              </p>
            )}
            {stage === 'cuatro' && (
              <p className="pointer-events-none absolute left-2 top-2 rounded bg-raised-2/90 px-2 py-1 text-[11.5px] text-ink-dim">
                Conducir: <b>W/S</b> o flechas (avance, hasta {fmt(KEY_V, 1)} m/s) · <b>A/D</b> (giro) · sin teclas: frena y se queda quieto
              </p>
            )}
            <p className="pointer-events-none absolute bottom-2 left-2 rounded bg-raised-2/90 px-2 py-1 text-[11.5px] text-ink-dim">
              Motores: <b className="text-cont">verde</b> dentro de su par continuo, <b className="text-amber">ámbar</b> por encima, <b className="text-fault">rojo</b> recortado ·
              esfera azul: centro de masa calculado a bordo · flechas verdes: fuerza de contacto
              {biped && balanceOn ? ' · rombo naranja: capture point · cruz: centro de presiones pedido' : ''}
            </p>
          </div>
          <aside className="w-[400px] shrink-0 overflow-y-auto border-l border-seam p-3 text-[12.5px]">{s ? <Panels s={s} speed={shared.current.speed} rig={situation === 'banco'} posture={posture} drive={shared.current.drive} avgPower={shared.current.avgPower} balance={shared.current.balance} two={two ? shared.current.two : null} modes={modes} held={shared.current.sim?.held ?? false} ai={situation === 'ia' ? shared.current.ai : null} /> : null}</aside>
        </div>
      </div>
    </div>
  );
}

function applyPosture(sim: ProteoSim, posture: Posture) {
  sim.holdPose(POSTURES[posture].q);
  if (posture === 'molino') for (const s of ['izq', 'der']) sim.command(`hombro-cabeceo-${s}`, { kp: 0, dq: 4, kd: 2 });
}

/* ───────────── Escena ───────────── */

function Scene({ shared, paused, rig, terrain }: { shared: React.RefObject<Shared>; paused: boolean; rig: boolean; terrain: TerrainPiece[] | null }) {
  const acc = useRef(0);
  const count = useRef(0);
  const meter = useRef({ wall: 0, sim: 0 });
  useFrame((_, delta) => {
    const S = shared.current;
    const sim = S.sim;
    if (!sim || paused) return;
    const d = Math.min(delta, 0.05);
    acc.current += d;
    let n = 0;
    // Como mucho 40 pasos por fotograma: si el ordenador no llega, la simulación va más lenta (se indica), no se salta pasos.
    while (acc.current >= DT && n < 40) {
      // Equilibrio: la IMU entra en el estimador en cada paso; el lazo, a 240 Hz con los sensores.
      const bal = S.balance;
      if (bal) {
        bal.sense({ t: sim.t, imu: sim.imu }, DT);
        if (count.current % 2 === 0) bal.control(sim, sim.sensors(), 2 * DT);
      }
      // Fuerza sostenida de ensayo (crece en 1 s).
      if (S.force && count.current % 4 === 0) {
        const st = S.state;
        const q = st ? st.truth.base.q : { x: 0, y: 0, z: 0, w: 1 };
        const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)).setY(0).normalize();
        const f = S.force * Math.min(1, (sim.t - S.forceT0) / 1);
        sim.setExternalForce('torso', { x: fwd.x * f, y: 0, z: fwd.z * f });
      }
      // Sobre ruedas (Fase 6): un único controlador a bordo con sus etapas; las teclas son sus órdenes.
      const modes = S.modes;
      if (modes) {
        modes.sense({ t: sim.t, imu: sim.imu }, DT);
        modes.look(sim.depth);
        if (count.current % 2 === 0) {
          const k = S.keys;
          const f = (k.has('arrowup') || k.has('w') ? 1 : 0) - (k.has('arrowdown') || k.has('s') ? 1 : 0);
          const tr = (k.has('arrowleft') || k.has('a') ? 1 : 0) - (k.has('arrowright') || k.has('d') ? 1 : 0);
          const onFour = modes.stage === 'cuatro' || modes.stage === 'andar' || modes.stage === 'tres';
          // Navegación (Fase 13): las teclas toman el mando; al llegar a un punto, va al siguiente.
          const nav = modes.nav;
          if (nav?.goal && (f || tr)) {
            nav.stop();
            S.route = [];
          }
          if (nav?.info.state === 'llegado' && S.route.length) nav.go(...S.route.shift()!);
          modes.v = (onFour ? KEY_V : KEY_V2) * f;
          // IA (Fase 14): cruce en marcha; las teclas lo cancelan.
          const run = S.ai.run;
          if (run) {
            const g = modes.guard;
            const end = (note: string) => {
              modes.v = 0;
              if (modes.stage === 'andar') modes.toWheels();
              if (g) g.brake = true;
              S.ai.run = null;
              S.ai.note = note;
            };
            if (f || tr) end('Cancelado con las teclas.');
            else if (run.mode === 'cuatro' && g && g.odo.dist - run.d0 >= 1) end('Cruzado en cuatro ruedas (1 m recorrido según la odometría).');
            else if (sim.t > run.until) end(run.mode === 'cuatro' ? 'No avanzó 1 m en 15 s: no ha podido cruzar.' : 'Fin del gateo previsto: vuelve a rodar.');
            else if (run.mode === 'cuatro' || (modes.stage === 'andar' && sim.t - run.t0 > 6)) modes.v = 0.3;
          }
          modes.turn = (onFour ? KEY_TURN : KEY_TURN2) * tr;
          modes.control(sim, sim.sensors(), 2 * DT);
          S.two = modes.two;
          S.drive = modes.stage === 'cuatro' || modes.stage === 'tres' ? modes.drive : null;
        }
        count.current++;
      }
      const two = modes ? null : S.two;
      if (two) {
        two.sense({ t: sim.t, imu: sim.imu }, DT);
        if (count.current % 2 === 0) {
          const k = S.keys;
          two.v = KEY_V2 * ((k.has('arrowup') || k.has('w') ? 1 : 0) - (k.has('arrowdown') || k.has('s') ? 1 : 0));
          two.turn = KEY_TURN2 * ((k.has('arrowleft') || k.has('a') ? 1 : 0) - (k.has('arrowright') || k.has('d') ? 1 : 0));
          two.control(sim, sim.sensors(), 2 * DT);
        }
      }
      if (bal || two) count.current++;
      // Control de las ruedas a 240 Hz con lo que miden los sensores.
      const drv = modes ? null : S.drive;
      if (drv && count.current++ % 2 === 0) {
        const k = S.keys;
        const f = (k.has('arrowup') || k.has('w') ? 1 : 0) - (k.has('arrowdown') || k.has('s') ? 1 : 0);
        const t = (k.has('arrowleft') || k.has('a') ? 1 : 0) - (k.has('arrowright') || k.has('d') ? 1 : 0);
        if (k.has(' ')) drv.brake();
        else drv.drive(KEY_V * f, KEY_TURN * t);
        drv.update(sim, sim.state(), 2 * DT);
      }
      sim.step();
      acc.current -= DT;
      n++;
    }
    if (acc.current > DT * 40) acc.current = 0;
    meter.current.wall += d;
    meter.current.sim += n * DT;
    if (meter.current.wall > 1) {
      S.speed = meter.current.sim / meter.current.wall;
      meter.current = { wall: 0, sim: 0 };
    }
    S.state = sim.state();
    // Potencia media con una constante de 3 s.
    S.avgPower += Math.min(1, d / 3) * (S.state.battery.power - S.avgPower);
  });
  return (
    <>
      <color attach="background" args={['#eef1ec']} />
      <hemisphereLight args={['#ffffff', '#b9b2a6', 0.75]} />
      <directionalLight
        position={[1.5, 3, 2]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-1.5}
        shadow-camera-right={1.5}
        shadow-camera-top={1.5}
        shadow-camera-bottom={-1.5}
      />
      {terrain ? (
        <Track pieces={terrain} />
      ) : (
        <>
          <mesh rotation-x={-Math.PI / 2} receiveShadow>
            <planeGeometry args={[40, 40]} />
            <meshStandardMaterial color="#c9c6bd" roughness={0.95} />
          </mesh>
          <gridHelper args={[40, 200, '#aaa59a', '#bdb9af']} position={[0, 0.0005, 0]} />
        </>
      )}
      {rig && <Crane />}
      <Robot shared={shared} />
      <Overlays shared={shared} />
      <Cloud shared={shared} />
      <MapCells shared={shared} />
      <NavPath shared={shared} />
      {rig ? <OrbitControls target={[0, 0.7, 0]} maxPolarAngle={Math.PI / 2.02} minDistance={0.4} maxDistance={5} /> : <Follow shared={shared} />}
    </>
  );
}

/** Cámara orbital que se desplaza con el robot (sin girar con él). */
function Follow({ shared }: { shared: React.RefObject<Shared> }) {
  const ref = useRef<ElementRef<typeof OrbitControls>>(null);
  const last = useRef<THREE.Vector3 | null>(null);
  useFrame(({ camera }) => {
    const c = ref.current,
      s = shared.current.state;
    if (!c || !s) return;
    const b = s.truth.base.p;
    const p = new THREE.Vector3(b.x, 0.4, b.z);
    if (!last.current) {
      last.current = p.clone();
      c.target.copy(p);
    }
    const d = p.clone().sub(last.current);
    camera.position.add(d);
    c.target.add(d);
    last.current.copy(p);
    c.update();
  });
  return <OrbitControls ref={ref} maxPolarAngle={Math.PI / 2.02} minDistance={0.4} maxDistance={8} />;
}

/** La pista de pruebas: cada pieza con el color de su material y su nombre. */
function Track({ pieces }: { pieces: TerrainPiece[] }) {
  return (
    <group>
      {pieces.map((p, i) => (
        <mesh key={i} position={[p.pos.x, p.pos.y, p.pos.z]} rotation={new THREE.Euler(p.rotX ?? 0, 0, p.rotZ ?? 0, 'ZYX')} receiveShadow>
          <boxGeometry args={[p.half.x * 2, p.half.y * 2, p.half.z * 2]} />
          <meshStandardMaterial color={SURFACES[p.surface].color} roughness={p.surface === 'hielo' || p.surface === 'mojado' ? 0.15 : 0.9} />
        </mesh>
      ))}
      {pieces
        .filter((p) => p.surface !== 'hormigon' || p.rotZ || p.rotX || p.name.startsWith('Escalón'))
        .map((p, i) => (
          <Html key={`l${i}`} position={[p.pos.x, p.pos.y + p.half.y + 0.01, p.pos.z]} center style={{ pointerEvents: 'none' }}>
            <span className="whitespace-nowrap rounded bg-raised-2/85 px-1.5 py-0.5 text-[11px] font-semibold text-ink-dim">
              {p.name} · μ {fmt(SURFACES[p.surface].mu, 2)}
            </span>
          </Html>
        ))}
    </group>
  );
}

/** La grúa del banco: el torso cuelga de ella a 1 m. */
function Crane() {
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#d4a017', roughness: 0.6, metalness: 0.2 }), []);
  return (
    <group>
      {[-0.45, 0.45].map((z) => (
        <mesh key={z} position={[-0.3, 0.75, z]} material={mat} castShadow>
          <boxGeometry args={[0.04, 1.5, 0.04]} />
        </mesh>
      ))}
      <mesh position={[-0.3, 1.5, 0]} material={mat} castShadow>
        <boxGeometry args={[0.04, 0.04, 0.94]} />
      </mesh>
      <mesh position={[-0.15, 1.5, 0]} material={mat} castShadow>
        <boxGeometry args={[0.3, 0.03, 0.03]} />
      </mesh>
      <Line points={[[0, 1.5, 0], [0, 1.13, 0]]} color="#555" lineWidth={2} />
    </group>
  );
}

const MAT = {
  shell: new THREE.MeshStandardMaterial({ color: '#8a979e', roughness: 0.45 }),
  frame: new THREE.MeshStandardMaterial({ color: '#3b4247', roughness: 0.55, metalness: 0.3 }),
  battery: new THREE.MeshStandardMaterial({ color: '#2f5f8a', roughness: 0.5 }),
  tyre: new THREE.MeshStandardMaterial({ color: '#17191b', roughness: 0.9 }),
  hub: new THREE.MeshStandardMaterial({ color: '#9aa3a9', metalness: 0.7, roughness: 0.3 }),
  rim: new THREE.MeshStandardMaterial({ color: '#d9dcd6', roughness: 0.5, metalness: 0.2 }),
  sole: new THREE.MeshStandardMaterial({ color: '#4a4f45', roughness: 0.85 }),
  visor: new THREE.MeshStandardMaterial({ color: '#0f1a1d', roughness: 0.15, metalness: 0.4 }),
};

function apply(o: THREE.Object3D | null, pose: Pose) {
  if (!o) return;
  o.position.set(pose.p.x, pose.p.y, pose.p.z);
  o.quaternion.set(pose.q.x, pose.q.y, pose.q.z, pose.q.w);
}

/** Los eslabones (de sus formas de colisión) y un motor en cada junta, coloreado por su carga. */
function Robot({ shared }: { shared: React.RefObject<Shared> }) {
  const groups = useRef(new Map<string, THREE.Group | null>());
  const motors = useRef(new Map<string, THREE.Mesh | null>());
  const motorMats = useMemo(() => new Map(JOINTS.map((j) => [j.id, new THREE.MeshStandardMaterial({ color: '#127d43', roughness: 0.4 })])), []);
  useFrame(() => {
    const s = shared.current.state;
    if (!s) return;
    for (const l of LINKS) apply(groups.current.get(l.id) ?? null, s.links.get(l.id)!);
    for (const j of s.joints) {
      const spec = JOINT.get(j.id)!;
      const m = motors.current.get(j.id);
      const parent = s.links.get(spec.parent)!;
      if (m) {
        const p = toWorld(parent, spec.origin);
        m.position.set(p.x, p.y, p.z);
        // Cilindro (eje y) girado al eje de la junta, con la orientación del padre.
        const base = new THREE.Quaternion(parent.q.x, parent.q.y, parent.q.z, parent.q.w);
        const toAxis = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(spec.axis === 'x' ? 1 : 0, spec.axis === 'y' ? 1 : 0, spec.axis === 'z' ? 1 : 0));
        m.quaternion.copy(base.multiply(toAxis));
      }
      motorMats.get(j.id)!.color.set(loadColor(j.tau, spec.actuator, j.saturated));
    }
  });
  return (
    <group>
      {LINKS.map((l) => (
        <group key={l.id} ref={(o) => void groups.current.set(l.id, o)}>
          {l.shapes.map((sh, i) =>
            sh.kind === 'box' ? (
              <mesh
                key={i}
                position={[sh.at.x, sh.at.y, sh.at.z]}
                castShadow
                material={l.id === 'torso' && i === 1 ? MAT.battery : l.id === 'torso' && i === 3 ? MAT.tyre : sh.role === 'zapata' ? MAT.sole : l.id === 'torso' || l.id.startsWith('muslo') ? MAT.shell : MAT.frame}
              >
                <boxGeometry args={[sh.half.x * 2, sh.half.y * 2, sh.half.z * 2]} />
              </mesh>
            ) : (
              <group key={i} position={[sh.at.x, sh.at.y, sh.at.z]}>
                {/* Neumático (toro) y llanta clara: el aro de goma es lo que toca y amortigua. */}
                <mesh castShadow material={MAT.tyre}>
                  <torusGeometry args={[sh.radius - sh.halfWidth * 0.8, sh.halfWidth * 0.95, 12, 36]} />
                </mesh>
                <mesh rotation-x={Math.PI / 2} material={MAT.rim}>
                  <cylinderGeometry args={[sh.radius * 0.62, sh.radius * 0.62, sh.halfWidth * 1.3, 28]} />
                </mesh>
                {/* Radio pintado: se ve girar la rueda. */}
                <mesh position={[sh.radius * 0.3, 0, 0]} material={MAT.hub}>
                  <boxGeometry args={[sh.radius * 0.6, 0.01, sh.halfWidth * 1.4]} />
                </mesh>
              </group>
            ),
          )}
          {l.id === 'torso' && (
            // Ventana de las cámaras, empotradas en el frente del torso (no hay cabeza).
            <mesh position={[DIM.torso.x + 0.001, 0.06, 0]} material={MAT.visor}>
              <boxGeometry args={[0.004, 0.04, 0.1]} />
            </mesh>
          )}
          {l.id === 'torso' && (
            // LiDAR 360° (Fase 10): solo el soporte, para ver dónde irá.
            <mesh position={[0, DIM.torso.y + 0.016, -0.06]} material={MAT.frame}>
              <cylinderGeometry args={[0.03, 0.03, 0.024, 20]} />
            </mesh>
          )}
        </group>
      ))}
      {JOINTS.filter((j) => !j.wheel).map((j) => (
        <mesh key={j.id} ref={(o) => void motors.current.set(j.id, o)} material={motorMats.get(j.id)}>
          <cylinderGeometry args={[ACTUATORS[j.actuator].peak > 20 ? 0.032 : 0.024, ACTUATORS[j.actuator].peak > 20 ? 0.032 : 0.024, 0.03, 18]} />
        </mesh>
      ))}
    </group>
  );
}

/** Centro de masa (calculado a bordo), su proyección, el polígono de apoyo y las fuerzas de contacto. */
function Overlays({ shared }: { shared: React.RefObject<Shared> }) {
  const [, force] = useState(0);
  useFrame(() => force((k) => (k + 1) % 1000));
  const s = shared.current.state;
  if (!s) return null;
  const c = s.comModel;
  const sup = supportPoints(s);
  const hull = convexHull(sup.map((p) => ({ x: p.x, z: p.z })));
  return (
    <group>
      <mesh position={[c.x, c.y, c.z]}>
        <sphereGeometry args={[0.018, 16, 12]} />
        <meshStandardMaterial color="#08788a" />
      </mesh>
      <Line points={[[c.x, c.y, c.z], [c.x, 0.002, c.z]]} color="#08788a" lineWidth={1.5} dashed dashSize={0.02} gapSize={0.012} />
      <mesh position={[c.x, 0.003, c.z]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[0.012, 0.02, 20]} />
        <meshBasicMaterial color="#08788a" />
      </mesh>
      {hull.length >= 3 && <Line points={[...hull, hull[0]].map((p) => [p.x, 0.003, p.z] as [number, number, number])} color="#08788a" lineWidth={1.5} />}
      {shared.current.balance?.enabled && shared.current.balance.info && <BalanceMarks s={s} info={shared.current.balance.info} />}
      {s.contacts.map((ct) => {
        const pose = s.links.get(ct.link)!;
        const sh = LINK.get(ct.link)!.shapes[0];
        const at = toWorld(pose, sh.at);
        const base: [number, number, number] = [at.x, ct.role === 'rueda' ? 0.002 : at.y - 0.006, at.z];
        return <Line key={ct.link} points={[base, [base[0], base[1] + ct.force / 400, base[2]]]} color="#127d43" lineWidth={3} />;
      })}
    </group>
  );
}

/**
 * Capture point y centro de presiones pedido, dibujados en el suelo. El controlador los calcula en
 * el marco de sus pies (centro de las suelas, x hacia donde miran); aquí se colocan sobre los pies
 * dibujados.
 */
function BalanceMarks({ s, info }: { s: ProteoState; info: BalanceInfo }) {
  const soles = ['izq', 'der'].map((sd) => {
    const pose = s.links.get(`zapata-${sd}`)!;
    return { c: toWorld(pose, { x: 0, y: -DIM.sole.drop - DIM.sole.hy, z: 0 }), f: new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(pose.q.x, pose.q.y, pose.q.z, pose.q.w)) };
  });
  const on = ['izq', 'der'].map((sd) => info.loads[sd as 'izq' | 'der'] > 10);
  const use = soles.filter((_, i) => on[i]).length ? soles.filter((_, i) => on[i]) : soles;
  const o = use.reduce((a, x) => ({ x: a.x + x.c.x / use.length, y: a.y + x.c.y / use.length, z: a.z + x.c.z / use.length }), { x: 0, y: 0, z: 0 });
  const fwd = use.reduce((a, x) => a.add(x.f), new THREE.Vector3()).setY(0).normalize();
  const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  const at = (p: { x: number; z: number }): [number, number, number] => [o.x + fwd.x * p.x + right.x * p.z, o.y + 0.004, o.z + fwd.z * p.x + right.z * p.z];
  const cp = at(info.cp);
  const cop = at(info.cop);
  const color = info.risk ? '#c3352a' : info.saturated ? '#a8680a' : '#d0661c';
  return (
    <group>
      <mesh position={cp} rotation={[-Math.PI / 2, 0, Math.PI / 4]}>
        <planeGeometry args={[0.022, 0.022]} />
        <meshBasicMaterial color={color} side={THREE.DoubleSide} />
      </mesh>
      <Line points={[[cop[0] - 0.015, cop[1], cop[2]], [cop[0] + 0.015, cop[1], cop[2]]]} color="#3a2f8f" lineWidth={2.5} />
      <Line points={[[cop[0], cop[1], cop[2] - 0.015], [cop[0], cop[1], cop[2] + 0.015]]} color="#3a2f8f" lineWidth={2.5} />
    </group>
  );
}

/**
 * Puntos de apoyo según lo que el robot puede saber: qué eslabones tocan (sensores de fuerza de
 * zapatas y ruedas) y dónde están (cinemática con sus encoders). Zapata: las 4 esquinas de la
 * suela; rueda: el punto más bajo de la llanta.
 */
function supportPoints(s: ProteoState) {
  const pts: { x: number; y: number; z: number }[] = [];
  for (const ct of s.contacts) {
    const pose = s.links.get(ct.link)!;
    const sh = LINK.get(ct.link)!.shapes[0];
    if (ct.role === 'zapata' && sh.kind === 'box') {
      for (const a of [-1, 1]) for (const b of [-1, 1]) pts.push(toWorld(pose, { x: sh.at.x + a * sh.half.x, y: sh.at.y - sh.half.y, z: sh.at.z + b * sh.half.z }));
    } else if (ct.role === 'rueda') {
      const c = toWorld(pose, sh.at);
      pts.push({ x: c.x, y: c.y - DIM.wheelRadius, z: c.z });
    } else pts.push(toWorld(pose, sh.at));
  }
  return pts;
}

/* ───────────── Paneles ───────────── */

function Panels({ s, speed, rig, posture, drive, avgPower, balance, two, modes, held, ai }: { s: ProteoState; speed: number; rig: boolean; posture: Posture; drive: WheelDrive | null; avgPower: number; balance: BalanceController | null; two: TwoWheelBalance | null; modes: ProteoModes | null; held: boolean; ai: Shared['ai'] | null }) {
  const weight = TOTAL_MASS * GRAVITY;
  const total = s.contacts.reduce((a, c) => a + c.force, 0);
  const sup = supportPoints(s);
  const margin = sup.length ? stabilityMargin(sup, null, s.comModel) : null;
  const err = Math.hypot(s.comModel.x - s.truth.com.x, s.comModel.y - s.truth.com.y, s.comModel.z - s.truth.com.z);
  const byId = new Map(s.joints.map((j) => [j.id, j]));
  return (
    <div className="space-y-4">
      <section>
        <h3 className="label mb-1">Postura</h3>
        <p className="text-ink-dim">{POSTURES[modes ? (['cuatro', 'apoyar', 'recoger'].includes(modes.stage) ? 'cuatro' : 'dos') : posture].note}</p>
        <p className="mt-1 text-[11.5px] text-ink-faint">
          {rig
            ? 'En el banco la postura cambia en vivo: cada junta va a su ángulo con su lazo de impedancia y su par limitado.'
            : modes
              ? 'Sobre ruedas pasa de dos a cuatro ruedas y vuelve con la física («Transformar», parado). Sobre dos ruedas se equilibra como un péndulo invertido; sobre cuatro se sostiene en sus cuatro apoyos y la suspensión activa nivela el cuerpo. Desde cuatro ruedas puede andar a cuatro patas, una pata cada vez, y subir un escalón que las ruedas no suben.'
              : balance
              ? 'Sobre las zapatas la postura cambia en vivo y el control de equilibrio la acompaña. Pasar a ruedas empieza de nuevo (de las zapatas a las ruedas es de una fase posterior).'
              : 'En cuatro ruedas el robot se sostiene por sus cuatro apoyos (sin control de equilibrio: no le hace falta).'}{' '}
          Física: Rapier, paso de 1/480 s.
        </p>
      </section>
      <section>
        <h3 className="label mb-1">Equilibrio (calculado a bordo)</h3>
        <table className="w-full font-mono">
          <tbody>
            <Row k="Centro de masa: altura" v={`${fmt(s.comModel.y * 100, 1)} cm`} />
            <Row k="Apoyos" v={s.contacts.length ? s.contacts.map((c) => c.role).join(', ') : rig ? 'ninguno (colgado)' : 'ninguno'} />
            <Row
              k="Margen de estabilidad"
              v={margin == null ? '—' : `${fmt(margin * 100, 1)} cm${margin < 0 ? ' (fuera del polígono)' : ''}`}
              tone={margin == null ? undefined : margin < 0 ? 'text-fault' : margin < 0.02 ? 'text-amber' : 'text-cont'}
            />
          </tbody>
        </table>
        <p className="mt-1 text-[11.5px] text-ink-faint">
          Centro de masa: modelo + encoders + orientación del torso (en esta tabla, la de la simulación; el control de equilibrio usa la de su IMU). Margen: distancia del
          centro de masa proyectado al borde del polígono de apoyo (la línea azul del suelo).
        </p>
      </section>

      {balance && <BalancePanel b={balance} s={s} />}
      {modes && <ModesPanel m={modes} held={held} ai={ai} />}
      {two && <TwoWheelPanel b={two} held={held} />}
      {drive && <WheelsPanel drive={drive} />}
      <EnergyPanel s={s} avgPower={avgPower} />

      <section>
        <h3 className="label mb-1">Panel mecánico</h3>
        <p className="mb-1 text-[11.5px] text-ink-faint">
          Barra de recorrido: zona gris = recorrido de la junta, raya = ángulo medido, punto = pedido. Barra de par: % del par pico; la marca es el par continuo.
        </p>
        {LIMBS.map(([limb, name]) => (
          <div key={limb} className="mb-2">
            <div className="text-[11.5px] font-semibold text-ink-dim">{name}</div>
            <table className="w-full text-[11.5px]">
              <tbody>
                {JOINTS.filter((j) => j.limb === limb).map((j) => {
                  const st = byId.get(j.id)!;
                  return (
                    <tr key={j.id}>
                      <td className="w-[38%] pr-1 text-ink-dim">{j.label.replace(/ \((izquierd|derech)[oa]\)/, '')}</td>
                      <td className="w-[30%] pr-1">{j.wheel ? <span className="font-mono">{fmt(st.dq, 1)} rad/s</span> : <Travel j={j.id} q={st.q} cmd={st.command.q} kp={st.command.kp} />}</td>
                      <td className="w-[32%]">
                        <TorqueBar tau={st.tau} cls={j.actuator} sat={st.saturated} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </section>

      <section className="rounded border border-dashed border-seam-strong p-2">
        <h3 className="label mb-1">Verdad del simulador</h3>
        <p className="mb-1 text-[11.5px] text-ink-faint">Solo para comprobar: el robot no puede leer esto.</p>
        <table className="w-full font-mono">
          <tbody>
            <Row k="Masa en Rapier" v={`${fmt(s.truth.mass, 2)} kg`} />
            <Row k="Centro de masa: modelo − Rapier" v={`${fmt(err * 1000, 2)} mm`} />
            <Row k="Fuerzas de contacto / peso" v={rig ? 'colgado' : `${fmt(total, 0)} / ${fmt(weight, 0)} N`} />
            <Row k="Velocidad de la simulación" v={`${fmt(speed * 100, 0)} % del tiempo real`} tone={speed < 0.9 ? 'text-amber' : undefined} />
            <Row k="Velocidad del robot" v={`${fmt(Math.hypot(s.truth.comVel.x, s.truth.comVel.z), 2)} m/s`} />
            {balance && <Row k="Inclinación del torso: estimada − real" v={`${fmt(deg(balance.est.tiltError(s.truth.base.q)), 2)}°`} />}
          </tbody>
        </table>
        {!rig && (
          <table className="mt-1 w-full text-[11.5px]">
            <thead>
              <tr className="text-left text-ink-faint">
                <th className="font-normal">Rueda</th>
                <th className="font-normal">Suelo</th>
                <th className="font-normal">Buje</th>
                <th className="font-normal">Deslizamiento real</th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {s.truth.wheels.map((w) => (
                <tr key={w.id}>
                  <td className="font-sans text-ink-dim">{wheelName(w.id)}</td>
                  <td className="font-sans">{w.surface ? SURFACES[w.surface].label : 'en el aire'}</td>
                  <td>{fmt(w.hub, 2)} m/s</td>
                  <td className={Math.abs(w.slip) > 0.1 ? 'text-amber' : ''}>{fmt(w.slip, 2)} m/s</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

function Row({ k, v, tone }: { k: string; v: string; tone?: string }) {
  return (
    <tr>
      <td className="py-0.5 pr-2 font-sans text-ink-dim">{k}</td>
      <td className={`py-0.5 ${tone ?? ''}`}>{v}</td>
    </tr>
  );
}

/** Recorrido de una junta: el intervalo permitido, el ángulo medido y el pedido. */
function Travel({ j, q, cmd, kp }: { j: string; q: number; cmd: number; kp: number }) {
  const spec = JOINT.get(j)!;
  if (!spec.limits) {
    const turns = q / (2 * Math.PI);
    return (
      <span className="font-mono" title="Rotación continua: el encoder cuenta vueltas">
        {fmt(deg(q), 0)}° {Math.abs(turns) >= 1 ? `(${fmt(turns, 1)} v)` : ''}
      </span>
    );
  }
  const [lo, hi] = spec.limits;
  const span = Math.PI * 2.4; // escala común: ±216°
  const x = (a: number) => `${((a + span / 2) / span) * 100}%`;
  return (
    <div className="relative h-3" title={`${fmt(deg(q), 1)}° (recorrido ${fmt(deg(lo))}° … ${fmt(deg(hi))}°)`}>
      <div className="absolute top-1 h-1 rounded bg-seam" style={{ left: x(lo), width: `${((hi - lo) / span) * 100}%` }} />
      {kp > 0 && <div className="absolute top-[3px] h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-probe" style={{ left: x(cmd) }} />}
      <div className="absolute top-0 h-3 w-[2px] -translate-x-1/2 bg-ink" style={{ left: x(q) }} />
    </div>
  );
}

function TorqueBar({ tau, cls, sat }: { tau: number; cls: keyof typeof ACTUATORS; sat: boolean }) {
  const a = ACTUATORS[cls];
  const f = Math.min(1, Math.abs(tau) / a.peak);
  return (
    <div className="flex items-center gap-1">
      <div className="relative h-2 flex-1 rounded bg-seam/60">
        <div className="absolute inset-y-0 left-0 rounded" style={{ width: `${f * 100}%`, background: loadColor(tau, cls, sat) }} />
        <div className="absolute inset-y-[-2px] w-px bg-ink-faint" style={{ left: `${(a.continuous / a.peak) * 100}%` }} />
      </div>
      <span className="w-[52px] text-right font-mono text-[11px]">{fmt(tau, 1)} N·m</span>
    </div>
  );
}

const wheelName = (id: string) => (id.startsWith('rueda-mano') ? 'Mano ' : 'Pie ') + (id.endsWith('-izq') ? 'izq.' : 'der.');

/** Ruedas: lo que mide y decide el control de las ruedas (sin la verdad del simulador). */
function WheelsPanel({ drive }: { drive: WheelDrive }) {
  return (
    <section>
      <h3 className="label mb-1">Ruedas (calculado a bordo)</h3>
      <p className="text-ink-dim">
        {drive.mode === 'freno' ? 'Freno: cada rueda sujeta su posición.' : drive.mode === 'libre' ? 'Ruedas libres.' : `Orden: ${fmt(drive.v, 1)} m/s, giro ${fmt(drive.turn, 1)} rad/s.`}{' '}
        Estimado: <b className="font-mono text-ink">{fmt(drive.vEst, 2)} m/s</b>, giro <b className="font-mono text-ink">{fmt(drive.wEst, 2)} rad/s</b>.
      </p>
      <table className="mt-1 w-full text-[11.5px]">
        <thead>
          <tr className="text-left text-ink-faint">
            <th className="font-normal">Rueda</th>
            <th className="font-normal">Rumbo</th>
            <th className="font-normal">Pedida / medida / esperada</th>
            <th className="font-normal">Par máx.</th>
          </tr>
        </thead>
        <tbody className="font-mono">
          {drive.info.map((w) => (
            <tr key={w.id} className={w.slipping ? 'text-amber' : !w.contact ? 'text-ink-faint' : ''}>
              <td className="font-sans">{wheelName(w.id)}</td>
              <td title="Rumbo conseguido (pedido)">
                {fmt(deg(w.steer))}° ({fmt(deg(w.steerTarget))}°)
              </td>
              <td>
                {fmt(w.target, 2)} / {fmt(w.speed, 2)} / {fmt(w.expected, 2)}
              </td>
              <td>
                {w.slipping ? 'desliza ' : ''}
                {fmt(w.limit, 1)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[11.5px] text-ink-faint">
        Velocidades de la llanta en m/s. «Esperada»: la que le tocaría con el movimiento estimado. Una rueda que se aparta más de 5 cm/s + 10 % desliza (ámbar); el
        control de tracción le baja el par máximo. La estimación usa solo las ruedas: si patinan todas a la vez, solo se detecta en parte.
      </p>
    </section>
  );
}

/** Estado del control de equilibrio: todo calculado a bordo con encoders, IMU y células de carga. */
function BalancePanel({ b, s }: { b: BalanceController; s: ProteoState }) {
  const i = b.info;
  if (!i) return null;
  const cm = (x: number) => `${fmt(x * 100, 1)} cm`;
  const state = !b.enabled ? 'apagado: cada junta sujeta su ángulo' : i.risk ? 'riesgo de caída: se agacha' : i.saturated ? 'al límite del pie' : 'estable';
  const tone = !b.enabled ? 'text-ink-faint' : i.risk ? 'text-fault' : i.saturated ? 'text-amber' : 'text-cont';
  void s;
  return (
    <section>
      <h3 className="label mb-1">Equilibrio de pie (a bordo)</h3>
      <p className={`mb-1 font-semibold ${tone}`}>{b.est.calibrating ? 'Calibrando el giróscopo (quieto)…' : state}</p>
      <table className="w-full font-mono">
        <tbody>
          <Row k="Capture point (delante, derecha)" v={`${cm(i.cp.x)}, ${cm(i.cp.z)}`} />
          <Row k="Margen al borde del pie" v={cm(i.margin)} tone={i.margin < 0 ? 'text-fault' : i.margin < 0.02 ? 'text-amber' : 'text-cont'} />
          <Row k="Centro de presiones pedido" v={`${cm(i.cop.x)}${i.saturated ? ` (quería ${cm(i.copWanted.x)})` : ''}`} tone={i.saturated ? 'text-amber' : undefined} />
          <Row k="Centro de masa: posición, velocidad" v={`${cm(i.com.x)}, ${fmt(i.comVel.x, 2)} m/s`} />
          <Row k="Inclinación contra una fuerza" v={cm(i.lean)} />
          <Row k="Torso (IMU): cabeceo, alabeo" v={`${fmt(deg(i.pitch), 1)}°, ${fmt(deg(i.roll), 1)}°`} />
          <Row k="Carga de las zapatas (izq., der.)" v={`${fmt(i.loads.izq, 0)}, ${fmt(i.loads.der, 0)} N`} />
          <Row k="Sesgo del giróscopo estimado" v={`${fmt(deg(b.est.bias.length()), 2)} °/s`} />
        </tbody>
      </table>
      <p className="mt-1 text-[11.5px] text-ink-faint">
        Capture point: dónde tendría que estar el centro de presiones para que el robot se pare. El control lo devuelve al centro de los pies moviendo el centro de presiones
        con el par de los tobillos (zapatas), dentro de la suela. Las caderas mantienen el torso recto con la IMU. No hay paso de recuperación (llega con la locomoción, Fase
        7): un empujón que saca el capture point del pie lo tira.
      </p>
    </section>
  );
}

const STAGE_TEXT: Record<Stage, string> = {
  dos: 'Sobre dos ruedas',
  plegar: 'Plegándose (equilibrio encendido) y bajando los brazos',
  apoyar: 'Apoyado en los brazos: el peso pasa a las cuatro ruedas',
  cuatro: 'Sobre cuatro ruedas',
  recoger: 'Recogiendo las piernas (el peso vuelve a los pies)',
  levantar: 'Levantándose sobre dos ruedas',
  andar: 'Andando a cuatro patas',
  saltar: 'Saltando',
  caido: 'Caído',
  levantarse: 'Levantándose solo',
  tres: 'Sobre tres ruedas',
};
const CORNER_NAME = ['Mano izq.', 'Mano der.', 'Pie izq.', 'Pie der.'];

const CRAWL_PHASE: Record<CrawlPhase, string> = {
  quieto: 'Quieto, con las cuatro patas apoyadas',
  desplazar: 'Moviendo el cuerpo sobre las otras tres',
  paso: 'Pata en el aire',
  buscar: 'Bajando la pata hasta notar el suelo',
  cargar: 'Pasando peso a la pata',
};

const ROUTINE_TEXT: Record<Routine, string> = {
  'boca-abajo': 'Boca abajo: brazos por encima y delante, luego las piernas',
  'boca-arriba': 'Boca arriba: se sienta con los brazos, cae ladeado y rueda boca abajo',
  costado: 'De costado: brazos y piernas hacia la espalda',
  enderezar: 'De costado con las extremidades dobladas: enderezarlas',
  'del-reves': 'Sobre la tapa: los brazos por encima lo ponen boca arriba',
};

/** Levantarse: la rutina en curso (según cómo está tumbado, medido con la IMU), y cuántas lleva. */
/** Nube de puntos de las cámaras de profundidad (la última que llegó). Turquesa: entorno; rosa: propio cuerpo. */
function Cloud({ shared }: { shared: React.RefObject<Shared> }) {
  const max = CAMERAS.length * 576;
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(max * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(max * 3), 3));
    g.setDrawRange(0, 0);
    return g;
  }, [max]);
  const last = useRef(-1);
  useFrame(() => {
    const sim = shared.current.sim;
    const f = sim?.depth;
    const st = shared.current.state;
    if (!f || !st || f.t === last.current) return;
    last.current = f.t;
    // Para dibujar: con la pose del torso de ahora (la nube tiene 50–150 ms; se nota al moverse).
    const self = shared.current.modes?.guard?.cloud;
    const pos = geo.attributes.position as THREE.BufferAttribute,
      col = geo.attributes.color as THREE.BufferAttribute;
    const c = new THREE.Color();
    f.points.slice(0, max).forEach((pt, i) => {
      const w = toWorld(st.truth.base, pt.p);
      pos.setXYZ(i, w.x, w.y, w.z);
      c.set(self?.[i]?.self ? 0xd0408a : 0x08788a);
      col.setXYZ(i, c.r, c.g, c.b);
    });
    geo.setDrawRange(0, Math.min(max, f.points.length));
    pos.needsUpdate = col.needsUpdate = true;
  });
  return (
    <points geometry={geo} frustumCulled={false}>
      <pointsMaterial size={0.02} vertexColors sizeAttenuation depthTest={false} transparent opacity={0.85} />
    </points>
  );
}

const CELL_COLOR = { libre: new THREE.Color('#9cc9c4'), obstaculo: new THREE.Color('#a8680a'), hueco: new THREE.Color('#c3352a') };
/** Fase 12: el suelo libre se pinta con el material que reconoce. */
const MAT_COLOR = Object.fromEntries(MATERIAL_IDS.map((m) => [m, new THREE.Color(MATERIALS[m].draw)])) as Record<Material, THREE.Color>;
/**
 * El mapa del robot (Fase 11), en el suelo: verde agua, suelo visto; ámbar, obstáculo; rojo, hueco.
 * Con el reconocimiento del suelo (Fase 12), el suelo visto lleva el color del material que reconoce.
 * Está en el marco de la odometría y se dibuja desde donde empezó: si la odometría deriva, se ve.
 */
function MapCells({ shared }: { shared: React.RefObject<Shared> }) {
  const max = 40000;
  const ref = useRef<THREE.InstancedMesh>(null);
  const last = useRef(-1);
  const next = useRef(0);
  useFrame(({ clock }) => {
    const map = shared.current.modes?.guard?.map;
    const ground = shared.current.modes?.guard?.ground;
    // Redibujar decenas de miles de celdas es caro: como mucho dos veces por segundo.
    if (map && clock.elapsedTime < next.current) return;
    next.current = clock.elapsedTime + 0.5;
    const mesh = ref.current;
    if (!mesh) return;
    if (!map) return void (mesh.count = 0);
    const key = map.cells.size * 1e6 + (ground?.cells.size ?? 0);
    if (key === last.current) return;
    last.current = key;
    const o = shared.current.origin;
    const m4 = new THREE.Matrix4();
    let i = 0;
    for (const [k, c] of map.cells) {
      if (i >= max) break;
      const [ix, iz] = k.split(',').map(Number);
      m4.makeTranslation(o.x + (ix + 0.5) * map.cell, o.y + 0.002 + (c.cls === 'libre' ? 0 : 0.001), o.z + (iz + 0.5) * map.cell);
      mesh.setMatrixAt(i, m4);
      const mat = c.cls === 'libre' ? ground?.cells.get(k) : undefined;
      mesh.setColorAt(i++, mat?.best && mat.n >= 5 ? MAT_COLOR[mat.best] : CELL_COLOR[c.cls]);
    }
    mesh.count = i;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, max]} frustumCulled={false}>
      <boxGeometry args={[0.046, 0.001, 0.046]} />
      <meshBasicMaterial transparent opacity={0.55} />
    </instancedMesh>
  );
}

const withSlam = (g: Guard, on: boolean) => ((g.slam = on), g);

const NAV_STATE: Record<NavState, string> = { parado: 'parado', siguiendo: 'siguiendo el camino', girando: 'girando en arco', llegado: 'llegado', 'sin camino': 'sin camino (lo vuelve a intentar)', bloqueado: 'bloqueado' };

/**
 * Fase 13: el camino que planifica (violeta) y el destino, en el marco del mapa. Un clic en el suelo
 * da un destino nuevo (es una orden, como las teclas: no toca el estado físico).
 */
function NavPath({ shared }: { shared: React.RefObject<Shared> }) {
  const line = useMemo(() => new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#6b3fa0', depthTest: false })), []);
  const goal = useRef<THREE.Mesh>(null);
  const last = useRef<unknown>(null);
  useFrame(() => {
    const nav = shared.current.modes?.nav;
    const o = shared.current.origin;
    line.visible = !!nav?.goal && nav.path.length > 1;
    if (goal.current) {
      goal.current.visible = !!nav?.goal;
      if (nav?.goal) goal.current.position.set(o.x + nav.goal[0], o.y + 0.01, o.z + nav.goal[1]);
    }
    if (!nav || nav.path === last.current) return;
    last.current = nav.path;
    line.geometry.setFromPoints(nav.path.map(([x, z]) => new THREE.Vector3(o.x + x, o.y + 0.012, o.z + z)));
  });
  const pick = (e: { point: THREE.Vector3; delta: number; stopPropagation: () => void }) => {
    const nav = shared.current.modes?.nav;
    if (!nav || e.delta > 4) return;
    e.stopPropagation();
    const o = shared.current.origin;
    shared.current.route = [];
    nav.go(e.point.x - o.x, e.point.z - o.z);
  };
  return (
    <>
      <primitive object={line} renderOrder={2} />
      <mesh ref={goal} rotation-x={-Math.PI / 2} visible={false} renderOrder={2}>
        <ringGeometry args={[0.06, 0.1, 24]} />
        <meshBasicMaterial color="#6b3fa0" depthTest={false} />
      </mesh>
      {shared.current.modes?.nav && (
        <mesh rotation-x={-Math.PI / 2} position={[0, shared.current.origin.y + 0.001, 0]} onClick={pick}>
          <planeGeometry args={[40, 40]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      )}
    </>
  );
}

/** Fase 13: estado de la navegación y del SLAM. */
function NavTable({ nav, g }: { nav: Navigator; g: Guard }) {
  const i = nav.info;
  const mt = g.match;
  return (
    <>
      <table className="mt-1 w-full font-mono">
        <tbody>
          <Row k="Navegación" v={nav.goal ? NAV_STATE[i.state] : 'sin destino'} tone={i.state === 'bloqueado' || i.state === 'sin camino' ? 'text-amber' : undefined} />
          {nav.goal && <Row k="Destino: x, z; distancia, error de rumbo" v={`${fmt(nav.goal[0], 2)}, ${fmt(nav.goal[1], 2)} m; ${fmt(i.dist, 2)} m, ${fmt(deg(i.err), 0)}°`} />}
          {nav.goal && <Row k="Camino, planes" v={`${fmt(Math.max(0, nav.path.length - 1) * 0.05, 1)} m aprox., ${i.plans}`} />}
          <Row k="SLAM: correcciones" v={g.slam ? String(g.corrections) : 'apagado'} />
          {g.slam && mt && <Row k="Último encaje: sin mover → mejor (pts)" v={`${fmt(mt.base, 0)} → ${fmt(mt.score, 0)}${mt.used ? `, corrige ${fmt(Math.hypot(mt.dx, mt.dz) * 100, 0)} cm, ${fmt(deg(mt.dyaw), 1)}°` : ''}`} />}
        </tbody>
      </table>
      <p className="mt-1 text-[11.5px] text-ink-faint">
        Camino A* sobre su mapa, apartado de lo que vio el radio que barre al girar. Lo sigue a 0,3 m/s con curvas de 70 cm de radio como mínimo; el freno por cámaras sigue debajo. El SLAM encaja cada nube con el mapa y corrige la odometría.
      </p>
    </>
  );
}

/** Fase 14: lo que mide la IA, lo que predice para cada modo y lo que elige. */
function AiTable({ ai }: { ai: Shared['ai'] }) {
  const d = ai.decision;
  return (
    <>
      {d && !d.blind ? (
        <>
          <p className="mt-2 text-ink-dim">
            Mide un escalón de {fmt(d.features.h * 100, 1)} cm y un agarre μ {fmt(d.features.mu, 2)}. Elige: <b className="text-ink">{d.choice ? MODE_LABEL[d.choice] : 'no cruzar'}</b>
          </p>
          <table className="mt-1 w-full font-mono">
            <thead>
              <tr className="text-left text-ink-faint">
                <th className="font-normal">Modo</th>
                <th className="font-normal">P(cruza)</th>
                <th className="font-normal">Tiempo</th>
                <th className="font-normal">Energía</th>
                <th className="font-normal">Coste</th>
              </tr>
            </thead>
            <tbody>
              {d.options.map((o) => (
                <tr key={o.mode} className={o.mode === d.choice ? 'text-probe' : undefined}>
                  <td>{MODE_LABEL[o.mode]}</td>
                  <td className={o.p < 0.5 ? 'text-amber' : undefined}>{fmt(o.p * 100, 0)} %</td>
                  <td>{fmt(o.time, 0)} s</td>
                  <td>{fmt(o.wh, 2)} Wh</td>
                  <td>{fmt(o.cost, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        !d && <p className="mt-2 text-ink-dim">Pulsa «Decidir y cruzar»: mide el escalón y el suelo con las cámaras y elige.</p>
      )}
      {ai.note && <p className="mt-1 text-amber">{ai.note}</p>}
      <p className="mt-1 text-[11.5px] text-ink-faint">
        Aprendido de {DATA.rows.filter((r) => r.set === 'train').length} ensayos con la física (cada modo contra escalones de 0 a 6 cm en cinco suelos). Coste = segundos + energía y riesgo con los pesos de la prioridad. Para cruzar quita el freno por cámaras, que vería el escalón como obstáculo.
      </p>
    </>
  );
}

/** Freno por cámaras: espacio libre delante y detrás y por qué se acaba. */
function GuardTable({ g }: { g: Guard }) {
  const i = g.info;
  const room = (d: number | null, why: string) => (d === null ? 'libre 1,5 m' : `${fmt(d * 100, 0)} cm: ${why}`);
  return (
    <>
      <table className="mt-1 w-full font-mono">
        <tbody>
          <Row k="Delante" v={room(i.ahead, i.whyAhead)} tone={i.ahead !== null && i.ahead < 0.2 ? 'text-amber' : undefined} />
          <Row k="Detrás" v={room(i.behind, i.whyBehind)} tone={i.behind !== null && i.behind < 0.2 ? 'text-amber' : undefined} />
          <Row k="Puntos, propio cuerpo" v={`${i.points}, ${fmt(i.self * 100, 0)} %`} />
          {g.map && <Row k="Mapa: celdas libres, obstáculo, hueco" v={`${g.map.counts.libre}, ${g.map.counts.obstaculo}, ${g.map.counts.hueco}`} />}
          <Row k="Odometría: x, z, rumbo, recorrido" v={`${fmt(g.odo.x, 2)}, ${fmt(g.odo.z, 2)} m, ${fmt(deg(g.odo.yaw), 0)}°, ${fmt(g.odo.dist, 1)} m`} />
          {g.ground && <Row k="Suelo bajo el robot, agarre supuesto delante" v={`${g.info.under ? MATERIALS[g.info.under].label : '—'}, μ ${g.info.mu === null ? '—' : fmt(g.info.mu, 2)}`} tone={g.info.mu !== null && g.info.mu < 0.2 ? 'text-amber' : undefined} />}
          {g.ground && <Row k="Frenada que planifica, aceleración máxima" v={`${fmt(g.info.decel, 2)}, ${Number.isFinite(g.info.grip) ? fmt(g.info.grip, 2) : '—'} m/s²`} />}
          <Row k="Edad de la nube" v={Number.isFinite(i.age) ? `${fmt(i.age * 1000, 0)} ms` : '—'} tone={i.age > g.p.stale ? 'text-fault' : undefined} />
        </tbody>
      </table>
      <p className="mt-1 text-[11.5px] text-ink-faint">
        Diez cámaras de profundidad en el torso (10 Hz, 0,1–5 m). A bordo quita los puntos de su propio cuerpo con los encoders, nivela con la IMU y mira el pasillo por el que va a pasar: algo de más de 3 cm, un hueco o suelo sin ver lo hacen frenar a tiempo.
      </p>
    </>
  );
}

function RecoveryTable({ m }: { m: ProteoModes }) {
  const r = m.recovery.info;
  return (
    <>
      <table className="mt-1 w-full font-mono">
        <tbody>
          <Row k="Rutina" v={r.state === 'trabajando' ? ROUTINE_TEXT[r.routine] : r.state === 'hecho' ? 'En cuatro ruedas' : `No puede (${r.lying})`} tone={r.state === 'no puede' ? 'text-fault' : undefined} />
          <Row k="Movimiento, rutinas hechas" v={`${Math.max(0, r.move) + 1} de ${ROUTINES[r.routine].length}, ${r.attempts}`} />
        </tbody>
      </table>
      <p className="mt-1 text-[11.5px] text-ink-faint">
        Al acabar cada rutina espera a estar quieto (giróscopo), mira con la IMU cómo ha quedado y elige la siguiente. Los hombros giran sin límite: los brazos pasan por encima del torso.
      </p>
    </>
  );
}

const JUMP_PHASE: Record<JumpPhase, string> = {
  quieto: 'En el suelo',
  agachar: 'Agachándose 8 cm',
  impulso: 'Empujando con las cuatro extremidades',
  vuelo: 'En el aire (ninguna rueda carga)',
  aterrizar: 'Aterrizando: blando y amortiguado',
};

/** El salto: fase, saltos hechos, el último vuelo medido por las células de carga, y la carga de cada rueda. */
function JumpTable({ m }: { m: ProteoModes }) {
  const j = m.jump.info;
  return (
    <>
      <table className="mt-1 w-full font-mono">
        <tbody>
          <Row k="Fase del salto" v={m.info.stage === 'saltar' ? JUMP_PHASE[j.phase] : 'Terminado'} />
          <Row k="Saltos y caídas, último vuelo" v={`${j.jumps}, ${fmt(j.flight * 1000, 0)} ms`} />
          <Row k="Carga por rueda (mano izq., der.; pie izq., der.)" v={m.loads.map((l) => fmt(l, 0)).join(' · ') + ' N'} />
        </tbody>
      </table>
      <p className="mt-1 text-[11.5px] text-ink-faint">
        Las cuatro extremidades siguen la misma altura del cuerpo con aceleración constante: así el cuerpo sube sin girar. Si las cuatro ruedas dejan de cargar y el acelerómetro marca caída libre,
        pasa a aterrizar aunque no lo haya pedido.
      </p>
    </>
  );
}

/** El gateo: qué pata se mueve, el margen previsto del centro de masa y la carga de cada pata. */
function ThreeTable({ m }: { m: ProteoModes }) {
  const th = m.three!;
  const st = th.st;
  const next = th.steps[0];
  return (
    <table className="mt-1 w-full font-mono">
      <tbody>
        <Row k="Extremidad levantada" v={CORNER_NAME[st.lifted]} />
        <Row k="Cambio de postura" v={!next ? 'Hecho' : next.swing !== undefined ? `Paso: ${CORNER_NAME[next.swing].toLowerCase()}` : next.lift ? 'Levantando' : next.lift === false ? 'Bajando' : 'Recolocando'} />
        <Row k="Margen del centro de masa en el triángulo" v={`${fmt(st.margin * 100, 1)} cm`} tone={st.margin < 0.04 ? 'text-amber' : undefined} />
        <Row k="Aceleración lateral permitida" v={`${fmt(m.drive.limits.lat, 2)} m/s²`} />
        <Row k="Carga de la rueda levantada" v={`${fmt(m.loads[st.lifted], 0)} N`} tone={m.loads[st.lifted] > 5 ? 'text-fault' : undefined} />
      </tbody>
    </table>
  );
}

function CrawlTable({ m }: { m: ProteoModes }) {
  const c = m.crawl!;
  const ci = c.info;
  const loads = m.loads;
  return (
    <>
      <table className="mt-1 w-full font-mono">
        <tbody>
          <Row k="Fase del paso" v={CRAWL_PHASE[ci.phase]} />
          <Row k="Pata (siguiente o en el aire), ciclos" v={`${CORNER_NAME[ci.leg]}, ${ci.cycles}`} />
          <Row k="Margen previsto del centro de masa" v={`${fmt(ci.margin * 100, 1)} cm`} tone={ci.margin < 0.02 ? 'text-amber' : undefined} />
          <Row k="Error de la cinemática inversa" v={`${fmt(ci.ikErr * 1000, 1)} mm`} tone={ci.ikErr > 0.005 ? 'text-amber' : undefined} />
        </tbody>
      </table>
      <table className="mt-1 w-full text-[11.5px]">
        <thead>
          <tr className="text-left text-ink-faint">
            <th className="font-normal">Pata</th>
            <th className="font-normal">Carga</th>
          </tr>
        </thead>
        <tbody>
          {CORNERS.map((k, n) => (
            <tr key={k} className={ci.leg === n && ci.phase !== 'quieto' && ci.phase !== 'desplazar' ? 'text-probe' : ''}>
              <td className="text-ink-dim">{CORNER_NAME[n]}</td>
              <td className={`font-mono ${(loads[n] ?? 0) < 10 ? 'text-amber' : ''}`}>{fmt(loads[n] ?? 0, 0)} N</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[11.5px] text-ink-faint">
        Gateo: antes de levantar una pata, el cuerpo se desplaza hasta que el centro de masa queda dentro del triángulo de las otras tres, con 4 cm de margen. La pata sube 7 cm,
        avanza y baja hasta que su célula de carga nota el suelo: así sube un escalón que no conoce. La IMU mantiene el cuerpo a −75°. ↑ avanza, ↓ retrocede.
      </p>
    </>
  );
}

/** El trote: velocidad medida por las patas, error de nivel y qué pareja está en el aire. */
function TrotTable({ m }: { m: ProteoModes }) {
  const ti = m.trot!.info;
  const loads = m.loads;
  return (
    <>
      <table className="mt-1 w-full font-mono">
        <tbody>
          <Row k="Velocidad medida (patas), pedida" v={`${fmt(ti.v, 2)}, ${fmt(ti.vCmd, 2)} m/s`} />
          <Row k="Pareja en el aire, medios ciclos" v={`${ti.swing === 0 ? 'mano izq. + pie der.' : 'mano der. + pie izq.'}, ${ti.steps}`} />
          <Row k="Medio ciclo (más corto al correr)" v={`${fmt(ti.half, 2)} s`} />
          <Row k="Pendiente estimada: adelante, de lado" v={`${fmt(deg(Math.atan(m.trot!.slope.x)), 0)}°, ${fmt(deg(Math.atan(m.trot!.slope.z)), 0)}°`} />
          <Row k="Error de nivel: alabeo, cabeceo" v={`${fmt(deg(ti.roll), 1)}°, ${fmt(deg(ti.pitch), 1)}°`} tone={Math.max(Math.abs(ti.roll), Math.abs(ti.pitch)) > 0.08 ? 'text-amber' : undefined} />
        </tbody>
      </table>
      <table className="mt-1 w-full text-[11.5px]">
        <tbody>
          {CORNERS.map((k, n) => (
            <tr key={k}>
              <td className="text-ink-dim">{CORNER_NAME[n]}</td>
              <td className={`font-mono ${(loads[n] ?? 0) < 10 ? 'text-ink-faint' : ''}`}>{fmt(loads[n] ?? 0, 0)} N</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[11.5px] text-ink-faint">
        Trote: las patas van por parejas en diagonal, 0,3 s en el aire cada una. Con dos apoyos el centro de masa solo está cerca de la diagonal: lo sostienen el ritmo y dónde pisa. La
        velocidad sale de la odometría de las patas; el pie se adelanta o se retrasa según la que sobra o falta, y la IMU estira o encoge las patas de apoyo para ir nivelado. En cuesta, la pendiente sale de las dos diagonales apoyadas: el torso se inclina con ella, cada pie baja hasta donde estará el suelo y va más despacio cuanto más empinado. ↑ avanza.
      </p>
    </>
  );
}

/** Modo sobre ruedas, la transformación y la suspensión: todo a bordo (encoders, IMU, células de carga). */
function ModesPanel({ m, held, ai }: { m: ProteoModes; held: boolean; ai: Shared['ai'] | null }) {
  const i = m.info;
  const sp = m.susp.info;
  const busy = i.stage === 'tres' ? !!m.three?.steps.length : i.stage !== 'dos' && i.stage !== 'cuatro' && i.stage !== 'andar' && i.stage !== 'caido';
  const tone = i.stage === 'caido' ? 'text-fault' : busy ? 'text-amber' : 'text-cont';
  const total = i.armLoad + i.legLoad;
  return (
    <section>
      <h3 className="label mb-1">Modo sobre ruedas (a bordo)</h3>
      <p className={`mb-1 font-semibold ${tone}`}>{held ? 'En su soporte de arranque: calibrando el giróscopo…' : STAGE_TEXT[i.stage]}</p>
      {busy && (
        <div className="mb-1 h-1.5 rounded bg-seam/60" title="Avance de la etapa">
          <div className="h-full rounded bg-amber" style={{ width: `${i.progress * 100}%` }} />
        </div>
      )}
      {i.note && <p className="mb-1 text-amber">{i.note}</p>}
      <div className="mb-1" title="Reparto del peso medido por las células de carga de las ruedas">
        <div className="flex justify-between text-[11.5px] text-ink-dim">
          <span>Brazos {fmt(i.armLoad, 0)} N</span>
          <span>Pies {fmt(i.legLoad, 0)} N</span>
        </div>
        <div className="flex h-2 overflow-hidden rounded bg-seam/60">
          <div className="h-full bg-probe" style={{ width: `${total > 1 ? (i.armLoad / total) * 100 : 0}%` }} />
          <div className="h-full flex-1 bg-cont" />
        </div>
      </div>
      {m.three && i.stage === 'tres' && <ThreeTable m={m} />}
      {m.trot && i.stage === 'andar' && <TrotTable m={m} />}
      {m.crawl && !m.trot && i.stage === 'andar' && <CrawlTable m={m} />}
      {(i.stage === 'saltar' || m.jump.info.jumps > 0) && <JumpTable m={m} />}
      {(i.stage === 'levantarse' || m.recovery.info.attempts > 0) && <RecoveryTable m={m} />}
      {m.guard && <GuardTable g={m.guard} />}
      {m.nav && m.guard && <NavTable nav={m.nav} g={m.guard} />}
      {ai && <AiTable ai={ai} />}
      {sp && (i.stage === 'cuatro') && (
        <>
          <table className="mt-1 w-full font-mono">
            <tbody>
              <Row k="Cuerpo respecto a nivelado (IMU): cabeceo, alabeo" v={`${fmt(deg(sp.pitch), 1)}°, ${fmt(deg(sp.roll), 1)}°`} tone={Math.abs(sp.roll) > 0.05 ? 'text-amber' : undefined} />
              <Row k="Carga en diagonal (−1…1)" v={fmt(sp.warp, 2)} tone={Math.abs(sp.warp) > 0.25 ? 'text-amber' : undefined} />
            </tbody>
          </table>
          <table className="mt-1 w-full text-[11.5px]">
            <thead>
              <tr className="text-left text-ink-faint">
                <th className="font-normal">Esquina</th>
                <th className="font-normal">Suspensión (±3 cm)</th>
                <th className="font-normal">Carga</th>
              </tr>
            </thead>
            <tbody>
              {CORNERS.map((c, k) => (
                <tr key={c}>
                  <td className="text-ink-dim">{CORNER_NAME[k]}</td>
                  <td>
                    <div className="relative h-2.5 rounded bg-seam/60" title={`${fmt(sp.ext[k] * 100, 1)} cm`}>
                      <div className="absolute inset-y-[-2px] left-1/2 w-px bg-ink-faint" />
                      <div
                        className={`absolute inset-y-0 rounded ${Math.abs(sp.ext[k]) >= SUSP_TRAVEL - 1e-4 ? 'bg-fault' : 'bg-probe'}`}
                        style={{ left: `${50 + Math.min(0, sp.ext[k] / SUSP_TRAVEL) * 50}%`, width: `${(Math.abs(sp.ext[k]) / SUSP_TRAVEL) * 50}%` }}
                      />
                    </div>
                  </td>
                  <td className={`font-mono ${sp.loads[k] < 10 ? 'text-amber' : ''}`}>{fmt(sp.loads[k], 0)} N</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <p className="mt-1 text-[11.5px] text-ink-faint">
        Transformación: se pliega equilibrándose, baja los brazos hasta que sus ruedas notan el suelo, se apoya en ellos (sus ruedas quedan fijas) y las piernas pasan atrás
        rodando lo que pide el plan; al volver, al revés y el equilibrio se enciende con el centro de masa 3 cm por delante de los pies. Suspensión: cada esquina se alarga o
        acorta con la cinemática inversa de su brazo o pierna para nivelar el cuerpo (IMU) y repartir la carga en diagonal (células de carga).
      </p>
    </section>
  );
}

function TwoWheelPanel({ b, held }: { b: TwoWheelBalance; held: boolean }) {
  const i = b.info;
  if (!i) return null;
  const state = held
    ? 'En su soporte de arranque: calibrando el giróscopo (quieto)…'
    : !b.enabled
      ? 'control apagado: se cae'
      : i.fallen
        ? 'caído'
        : i.saturated
          ? 'ruedas al límite de par'
          : Math.abs(i.vRef) > 0.02 || Math.abs(b.turn) > 0
            ? 'conduciendo'
            : 'en equilibrio, sujetando su sitio';
  const tone = held ? 'text-ink-dim' : !b.enabled || i.fallen ? 'text-fault' : i.saturated ? 'text-amber' : 'text-cont';
  return (
    <section>
      <h3 className="label mb-1">Equilibrio sobre dos ruedas (a bordo, {b.mode.toUpperCase()})</h3>
      <p className={`mb-1 font-semibold ${tone}`}>{state}</p>
      <table className="w-full font-mono">
        <tbody>
          <Row k="Inclinación del péndulo" v={`${fmt(deg(i.theta), 2)}°, ${fmt(deg(i.thetaDot), 0)} °/s`} tone={Math.abs(i.theta) > 0.15 ? 'text-amber' : undefined} />
          <Row k="Velocidad: medida, pedida" v={`${fmt(i.v, 2)}, ${fmt(i.vRef, 2)} m/s`} />
          <Row k="Distancia al punto de parada" v={`${fmt((i.x - i.xRef) * 100, 1)} cm`} />
          <Row k="Giro (giróscopo)" v={`${fmt(i.yawRate, 2)} rad/s`} />
          <Row k="Par de ruedas: avance, giro" v={`${fmt(i.tau, 2)}, ${fmt(i.tauYaw, 2)} N·m`} tone={i.saturated ? 'text-amber' : undefined} />
          {b.mode === 'pid' && <Row k="Inclinación pedida (lazo de velocidad)" v={`${fmt(deg(i.thetaRef), 2)}°`} />}
          {b.mode === 'lqr' && <Row k="Ganancias K (x, v, θ, θ̇)" v={b.K.map((k) => fmt(k, 1)).join(' ')} />}
        </tbody>
      </table>
      <p className="mt-1 text-[11.5px] text-ink-faint">
        La inclinación es la del centro de masa del cuerpo respecto al eje de las ruedas, con la IMU y los encoders. El avance sale de las ruedas (odometría). LQR: par =
        −K·estado, con K de la ecuación de Riccati del péndulo linealizado (masas del modelo). PID: el error de velocidad pide una inclinación y un PD de inclinación da el
        par. Par de rueda limitado a ±4 N·m por motor, 8 entre las dos (curva par–velocidad).
      </p>
    </section>
  );
}

/** Batería, consumo y temperatura de los motores. */
function EnergyPanel({ s, avgPower }: { s: ProteoState; avgPower: number }) {
  const b = s.battery;
  const remainingWh = Math.max(0, b.soc * BATTERY.capacityAh * BATTERY.nominal);
  const hot = s.joints.reduce((a, j) => (j.temp > a.temp ? j : a));
  return (
    <section>
      <h3 className="label mb-1">Energía</h3>
      <div className="mb-1 flex items-center gap-2">
        <div className="relative h-2.5 flex-1 rounded bg-seam/60">
          <div className="absolute inset-y-0 left-0 rounded" style={{ width: `${b.soc * 100}%`, background: b.soc < 0.15 ? '#c3352a' : b.soc < 0.3 ? '#a8680a' : '#127d43' }} />
        </div>
        <span className="font-mono">{fmt(b.soc * 100, 1)} %</span>
      </div>
      <table className="w-full font-mono">
        <tbody>
          <Row k="Batería 6S 8 Ah" v={`${fmt(b.voltage, 2)} V · ${fmt(b.current, 1)} A`} tone={b.cutoff ? 'text-fault' : undefined} />
          <Row k="Potencia: motores + electrónica" v={`${fmt(s.motorPower, 0)} + ${fmt(s.basePower, 0)} W`} />
          <Row k="Gastado desde el arranque" v={`${fmt(b.usedWh, 2)} Wh`} />
          <Row k="Autonomía a este ritmo" v={avgPower > 1 ? `${fmt((remainingWh / avgPower) * 60, 0)} min` : '—'} />
          <Row k="Motor más caliente" v={`${JOINT.get(hot.id)!.label}: ${fmt(hot.temp, 1)} °C`} tone={hot.temp > T_DERATE ? 'text-fault' : hot.temp > 70 ? 'text-amber' : undefined} />
        </tbody>
      </table>
      {b.cutoff && <p className="text-[11.5px] text-fault">La protección de la batería ha cortado por tensión baja: los motores no tienen par.</p>}
      <p className="mt-1 text-[11.5px] text-ink-faint">
        Motor: τ·ω + I²·R (frenando devuelve energía). Desde {T_DERATE} °C el driver recorta el par pico hacia el continuo. La autonomía usa la potencia media de los
        últimos segundos.
      </p>
    </section>
  );
}
