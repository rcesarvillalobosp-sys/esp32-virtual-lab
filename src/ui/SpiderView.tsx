/**
 * Vista del robot araña (hexápodo con ESP32) en su pista: física real con Rapier (gravedad,
 * contactos y rozamiento por suelo), 18 servos con par y velocidad limitados, y dos HC-SR04 como
 * ojos. Todo lo que se dibuja sale del estado de la simulación (src/robot/world.ts); el panel
 * enseña lo que mide y decide el ESP32.
 */
import { Html, Line, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState, type ElementRef } from 'react';
import * as THREE from 'three';
import { pSuccess, type SpiderModel } from '../robot/ai';
import modelJson from '../robot/aiModel.json';
import { POLICIES, type Policy } from '../robot/bench';
import { explore, SpiderAI, type AiStep, type ControlMode, type Decision, type TurnMemory } from '../robot/controller';
import { senseAhead } from '../robot/perception';
import type { RobotCapabilities } from '../robotics/core/contracts';
import { tiltOf } from '../robotics/core/perception/terrainAhead';
import { HEXAPOD_SENSORS, hexapodCapabilities, hexapodFrame } from '../robotics/platforms/hexapod/platform';
import { LocomotionSupervisor, supervisedGait, type SupervisorOutput } from '../robotics/platforms/hexapod/supervisor';
import { LegAdaptation } from '../robot/legs';
import { PCA_LEFT, PCA_RIGHT, PINS } from '../robot/cosim';
import type { FromCosim } from '../robot/cosimWorker';
import { SPIDER_INO } from '../firmware/examplesRobot';
import { buildArduino } from '../firmware/runtime';
import { BODY, GAITS, inStance, LEG, LEG_NAMES, PATTERNS, SERVO, type Command, type GaitMode, type PatternId } from '../robot/spider';
import { buildTerrain, DT, initPhysics, SpiderSim, SURFACES, surfaceAt, type SpiderState, type TerrainPiece } from '../robot/world';

import { useSpiderView } from '../robot/viewStore';

const MODEL = modelJson as SpiderModel;

const STARTS = {
  inicio: { label: 'Inicio (madera)', x: 0.3, z: 0 },
  cable: { label: 'Ante el cable', x: 0.85, z: 0.3 },
  escalon: { label: 'Ante el escalón de 3 cm', x: 1.95, z: -0.75 },
  bordillo: { label: 'Ante el bordillo de 4,5 cm', x: 1.95, z: -0.25 },
  rampa: { label: 'Ante la rampa', x: 1.95, z: 0.5 },
  caja: { label: 'Ante la caja de 6,5 cm', x: 0.25, z: 0.7 },
  acantilado: { label: 'Sobre una plataforma de 7 cm (acantilado)', x: 0.25, z: -0.7, ground: 0.07 },
} as const;
type Start = keyof typeof STARTS;

/**
 * Pieza extra de un escenario (no está en la pista de las comparaciones): una plataforma de 7 cm
 * con caída libre por delante, para ver el reflejo de acantilado.
 */
const EXTRA: Partial<Record<Start, TerrainPiece>> = {
  acantilado: { kind: 'box', name: 'Plataforma de 7 cm', pos: { x: 0.3, y: 0.035, z: -0.7 }, half: { x: 0.25, y: 0.035, z: 0.25 }, surface: 'obstaculo' },
};

const deg = (r: number) => Math.round((r * 180) / Math.PI);
const cm = (m: number) => (m * 100).toFixed(1).replace('.', ',');

/** Se carga aparte (React.lazy en App.tsx) solo al abrirla: Rapier pesa ≈ 2 MB. */
export default function SpiderView() {
  return <SpiderBody />;
}

/** Estado compartido entre el bucle de física (dentro del Canvas) y el panel. */
interface Shared {
  sim: SpiderSim | null;
  state: SpiderState | null;
  decision: Decision | null;
  keys: Set<string>;
  history: { t: number; x: number; z: number }[];
  ai: SpiderAI | null;
  aiStep: AiStep | null;
  turn: TurnMemory;
  /** Firmware del ESP32 en cosimulación (modo «Firmware ESP32»). */
  fw: FirmwareLive;
  /** Locomoción: modo de marcha elegido a mano, patrón, si van los pies adaptativos y el supervisor. */
  gaitMode: GaitMode;
  pattern: PatternId | 'auto';
  advanced: boolean;
  sup: LocomotionSupervisor | null;
  supOut: SupervisorOutput | null;
}

interface FirmwareLive {
  status: 'parado' | 'compilando' | 'corriendo' | 'error' | 'terminado';
  message: string;
  lines: string[];
  last: FwLine | null;
  pulses: Record<string, (number | null)[]>;
  behind: number;
}

/** La línea JSON que imprime el firmware cada medio segundo. */
interface FwLine {
  t: number;
  etapa: string;
  marcha: string;
  laser_mm: number;
  altura_cm: number;
  ojos_cm: [number, number];
  decision: string;
  p_normal: number;
  p_terreno: number;
  vista_cm: number;
}

const NEW_FW = (): FirmwareLive => ({ status: 'parado', message: '', lines: [], last: null, pulses: {}, behind: 0 });

function SpiderBody() {
  const close = useSpiderView((s) => s.setOpen);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gait, setGait] = useState<GaitMode>('normal');
  const [pattern, setPattern] = useState<PatternId | 'auto'>('auto');
  const [advanced, setAdvanced] = useState(true);
  const [control, setControl] = useState<ControlMode>('ia');
  const [start, setStart] = useState<Start>('inicio');
  const [paused, setPaused] = useState(false);
  const [version, setVersion] = useState(0);
  const shared = useRef<Shared>({
    sim: null,
    state: null,
    decision: null,
    keys: new Set(),
    history: [],
    ai: null,
    aiStep: null,
    turn: { side: 0 },
    fw: NEW_FW(),
    gaitMode: 'normal',
    pattern: 'auto',
    advanced: true,
    sup: null,
    supOut: null,
  });
  const worker = useRef<Worker | null>(null);
  const [, tick] = useState(0);

  useEffect(() => {
    initPhysics().then(
      () => setReady(true),
      (e: unknown) => setError(String(e)),
    );
  }, []);

  // Un mundo nuevo al empezar o al reiniciar.
  useEffect(() => {
    if (!ready) return;
    const sim = new SpiderSim(STARTS[start]);
    const extra = EXTRA[start];
    if (extra) sim.addPiece(extra);
    sim.gait = { ...GAITS[gait].params };
    shared.current.sim = sim;
    shared.current.state = sim.state();
    shared.current.history = [];
    shared.current.ai = new SpiderAI(MODEL);
    shared.current.aiStep = null;
    shared.current.turn = { side: 0 };
    shared.current.supOut = null;
    return () => {
      shared.current.sim = null;
      sim.dispose();
    };
    // gait se aplica en vivo abajo; aquí solo al crear.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, start, version]);

  useEffect(() => {
    // Con la IA, la marcha la elige ella; si no, la del selector.
    if (shared.current.sim && control !== 'ia') shared.current.sim.gait = { ...GAITS[gait].params };
    if (control === 'ia') shared.current.ai = new SpiderAI(MODEL);
  }, [gait, version, ready, control]);

  // Modo firmware: se compila el programa del ESP32 (precompilado en la versión publicada) y se
  // ejecuta en un worker en cosimulación con la física. El worker manda el estado del robot.
  useEffect(() => {
    if (!ready || control !== 'firmware') return;
    const S = shared.current;
    S.fw = { ...NEW_FW(), status: 'compilando', message: 'Compilando el firmware con Clang…' };
    S.history = [];
    S.decision = { cmd: { vx: 0, turn: 0 }, reason: 'firmware: arrancando' };
    let cancelled = false;
    let w: Worker | null = null;
    buildArduino(SPIDER_INO).then(
      (b) => {
        if (cancelled) return;
        if (!b.ok || !b.wasm) {
          const first = b.diagnostics.find((d) => d.severity === 'error');
          S.fw = { ...S.fw, status: 'error', message: first ? `Línea ${first.line}: ${first.message}` : 'Error de compilación.' };
          return;
        }
        S.fw = {
          ...S.fw,
          status: 'corriendo',
          message: `${b.log === 'precompilado' ? 'Precompilado' : `Compilado en ${b.ms} ms`}: ${(b.wasm.length / 1024).toFixed(1)} KB de WebAssembly.`,
        };
        w = new Worker(new URL('../robot/cosimWorker.ts', import.meta.url), { type: 'module' });
        worker.current = w;
        w.onmessage = (e: MessageEvent<FromCosim>) => {
          const m = e.data;
          if (m.type === 'state') {
            S.state = m.state;
            S.fw.pulses = m.pulses;
            S.fw.behind = m.behind;
            const p = m.state.body.p;
            S.history.push({ t: m.state.t, x: p.x, z: p.z });
            while (S.history.length && S.history[0].t < m.state.t - 1.5) S.history.shift();
          } else if (m.type === 'serial') {
            const lines = (S.fw.lines.join('\n') + m.text).split('\n');
            S.fw.lines = lines.slice(-60);
            for (const l of lines)
              if (l.startsWith('{"t"')) {
                try {
                  S.fw.last = JSON.parse(l) as FwLine;
                } catch {
                  /* línea cortada */
                }
              }
            const l = S.fw.last;
            if (l) S.decision = { cmd: { vx: 0, turn: 0 }, reason: `firmware: ${l.etapa} · marcha ${l.marcha === 'terreno' ? 'terreno difícil' : 'normal'}` };
          } else if (m.type === 'error') S.fw = { ...S.fw, status: 'error', message: m.message };
          else if (m.type === 'done') S.fw = { ...S.fw, status: 'terminado' };
        };
        w.postMessage({ type: 'start', wasm: b.wasm, start: STARTS[start] });
      },
      (err: unknown) => {
        if (!cancelled) S.fw = { ...S.fw, status: 'error', message: String((err as Error)?.message ?? err) };
      },
    );
    return () => {
      cancelled = true;
      w?.terminate();
      worker.current = null;
      S.fw = NEW_FW();
    };
  }, [ready, control, start, version]);

  useEffect(() => {
    worker.current?.postMessage({ type: 'pause', paused });
  }, [paused]);

  // Locomoción avanzada: pies adaptativos y supervisor (reflejos, estabilidad, patrón automático).
  useEffect(() => {
    const S = shared.current;
    S.gaitMode = gait;
    S.pattern = pattern;
    S.advanced = advanced;
    S.sup = advanced ? new LocomotionSupervisor(pattern === 'auto', pattern === 'auto' ? 'tripode' : pattern) : null;
    if (S.sim) S.sim.adapt = advanced ? new LegAdaptation() : null;
  }, [gait, pattern, advanced, ready, start, version]);

  // Panel: 8 veces por segundo.
  useEffect(() => {
    const id = window.setInterval(() => tick((k) => k + 1), 125);
    return () => window.clearInterval(id);
  }, []);

  // Teclado: flechas o WASD en modo manual; Escape cierra.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return close(false);
      const k = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 'a', 's', 'd', 'q', 'e'].includes(k)) {
        shared.current.keys.add(k);
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => shared.current.keys.delete(e.key.toLowerCase());
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [close]);

  // El terreno es siempre el mismo (con semilla fija): el que se dibuja es el que usa la física.
  const terrain = useMemo(() => [...buildTerrain(), ...(EXTRA[start] ? [EXTRA[start]!] : [])], [start]);

  return (
    <div className="fixed inset-0 z-50 flex bg-ink/30 p-3" role="dialog" aria-modal="true" aria-label="Robot araña">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-seam-strong bg-panel shadow-xl">
        <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-seam px-4 py-2.5">
          <h2 className="mr-2 text-[15px] font-semibold">Robot araña: hexápodo con ESP32</h2>
          <Choice
            label="Control"
            value={control}
            options={[
              ['parado', 'Parado'],
              ['manual', 'Manual'],
              ['explorar', 'Explorar (reglas)'],
              ['ia', 'IA (aprendida)'],
              ['firmware', 'Firmware ESP32'],
            ]}
            onChange={setControl}
          />
          {control === 'ia' || control === 'firmware' ? (
            <span className="text-[12.5px] text-ink-dim">Marcha: la elige {control === 'ia' ? 'la IA' : 'el firmware'}</span>
          ) : (
            <Choice label="Marcha" value={gait} options={(Object.keys(GAITS) as GaitMode[]).map((g) => [g, GAITS[g].label])} onChange={setGait} />
          )}
          {control !== 'firmware' && (
            <>
              <Choice
                label="Patrón"
                value={pattern}
                options={[
                  ['auto', 'Automático'] as ['auto', string],
                  ...(Object.keys(PATTERNS) as PatternId[]).map((p) => [p, PATTERNS[p].label] as [PatternId, string]),
                ]}
                onChange={setPattern}
              />
              <label
                className="flex items-center gap-1.5 text-[12.5px] text-ink-dim"
                title="Cada pata busca el suelo con su interruptor; el supervisor vigila la estabilidad y los bordes"
              >
                <input type="checkbox" checked={advanced} onChange={(e) => setAdvanced(e.target.checked)} /> Pies adaptativos y reflejos
              </label>
            </>
          )}
          <label className="flex items-center gap-1.5 text-[12.5px] text-ink-dim">
            Empezar
            <select
              className="rounded border border-seam-strong bg-raised px-1 py-0.5 text-ink"
              value={start}
              onChange={(e) => setStart(e.target.value as Start)}
            >
              {(Object.keys(STARTS) as Start[]).map((s) => (
                <option key={s} value={s}>
                  {STARTS[s].label}
                </option>
              ))}
            </select>
          </label>
          <div className="ml-auto flex gap-2">
            <button className="key" onClick={() => setVersion((v) => v + 1)}>
              Reiniciar
            </button>
            <button className="key" onClick={() => setPaused((p) => !p)}>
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
            {ready && terrain && (
              <Canvas shadows camera={{ position: [-0.25, 0.45, 0.75], fov: 45, near: 0.01, far: 30 }} dpr={[1, 2]}>
                <Scene shared={shared} terrain={terrain} paused={paused} control={control} />
              </Canvas>
            )}
            {control === 'manual' && <ManualPad keys={shared.current.keys} />}
            <p className="pointer-events-none absolute bottom-2 left-2 rounded bg-raised-2/90 px-2 py-1 text-[11.5px] text-ink-dim">
              {control === 'firmware' && 'El ESP32 ejecuta su firmware (Arduino C++ compilado) y mueve el robot por I2C. '}
              Física: Rapier (gravedad 9,81 m/s², rozamiento según el suelo, paso de 1/240 s). Arrastra para girar la cámara; sigue al robot.
            </p>
          </div>
          <aside className="w-[360px] shrink-0 overflow-y-auto border-l border-seam p-3 text-[12.5px]">
            <Telemetry shared={shared.current} control={control} gait={gait} />
          </aside>
        </div>
      </div>
    </div>
  );
}

/* ───────────── Escena ───────────── */

function Scene({ shared, terrain, paused, control }: { shared: React.RefObject<Shared>; terrain: TerrainPiece[]; paused: boolean; control: ControlMode }) {
  const acc = useRef(0);
  const steps = useRef(0);
  useFrame((_, delta) => {
    const S = shared.current;
    const sim = S.sim;
    // Con el firmware, la física corre en el worker de cosimulación.
    if (!sim || paused || control === 'firmware') return;
    acc.current += Math.min(delta, 0.05);
    let n = 0;
    while (acc.current >= DT && n < 24) {
      // Control a 20 Hz (cada 12 pasos de física).
      if (steps.current++ % 12 === 0) {
        const st = S.state ?? sim.state();
        let cmd: Command = { vx: 0, turn: 0 };
        if (control === 'ia' && S.ai) {
          const d = S.ai.step(st);
          S.aiStep = d;
          S.decision = d;
          cmd = d.cmd;
        } else if (control === 'explorar') {
          S.decision = explore(st, S.turn);
          cmd = S.decision.cmd;
        } else if (control === 'manual') {
          const k = S.keys;
          const f = (k.has('arrowup') || k.has('w') ? 1 : 0) - (k.has('arrowdown') || k.has('s') ? 1 : 0);
          const t = (k.has('arrowleft') || k.has('a') ? 1 : 0) - (k.has('arrowright') || k.has('d') ? 1 : 0);
          const side = (k.has('e') ? 1 : 0) - (k.has('q') ? 1 : 0);
          cmd = { vx: 0.08 * f, vy: 0.05 * side, turn: 0.7 * t };
          S.decision = { cmd, reason: f || t || side ? 'órdenes del teclado' : 'esperando órdenes (flechas o WASD; Q y E de lado)' };
        } else S.decision = { cmd, reason: 'parado: de pie, sin andar' };
        // Locomoción: el modo (postura) lo da el controlador; el patrón y los reflejos, la plataforma.
        const base = { ...GAITS[control === 'ia' && S.aiStep ? S.aiStep.gait : S.gaitMode].params };
        if (S.advanced && S.sup) {
          const o = S.sup.update(hexapodFrame(st), st, cmd, base);
          S.supOut = o;
          sim.cmd = o.cmd;
          sim.gait = supervisedGait(base, o);
        } else {
          const pat: PatternId = S.pattern === 'auto' ? 'tripode' : S.pattern;
          // La velocidad no puede pasar de la que admite el patrón (el paso tiene que caber en el alcance).
          const lim = pat === 'tripode' ? Infinity : PATTERNS[pat].cruise;
          const k = Math.min(1, lim / Math.max(1e-9, Math.hypot(cmd.vx, cmd.vy ?? 0)));
          S.supOut = null;
          sim.cmd = { ...cmd, vx: cmd.vx * k, vy: (cmd.vy ?? 0) * k };
          sim.gait = { ...base, pattern: pat };
        }
      }
      sim.step();
      acc.current -= DT;
      n++;
    }
    S.state = sim.state();
    const p = S.state.body.p;
    S.history.push({ t: S.state.t, x: p.x, z: p.z });
    while (S.history.length && S.history[0].t < S.state.t - 1.5) S.history.shift();
  });
  return (
    <>
      <color attach="background" args={['#eef1ec']} />
      <hemisphereLight args={['#ffffff', '#b9b2a6', 0.7]} />
      <directionalLight
        position={[1.2, 2.5, 1.5]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-2}
        shadow-camera-right={2}
        shadow-camera-top={2}
        shadow-camera-bottom={-2}
        shadow-camera-far={8}
      />
      <Terrain pieces={terrain} />
      <Robot shared={shared} />
      <EyeBeams shared={shared} />
      <Follow shared={shared} />
    </>
  );
}

function Follow({ shared }: { shared: React.RefObject<Shared> }) {
  const ref = useRef<ElementRef<typeof OrbitControls>>(null);
  const last = useRef<THREE.Vector3 | null>(null);
  useFrame(({ camera }) => {
    const c = ref.current,
      s = shared.current.state;
    if (!c || !s) return;
    const p = new THREE.Vector3(s.body.p.x, s.body.p.y, s.body.p.z);
    if (!last.current) {
      last.current = p.clone();
      c.target.copy(p);
      camera.position.set(p.x - 0.45, p.y + 0.35, p.z + 0.55);
    }
    // La cámara se desplaza con el robot (sin girar con él).
    const d = p.clone().sub(last.current);
    camera.position.add(d);
    c.target.add(d);
    last.current.copy(p);
    c.update();
  });
  return <OrbitControls ref={ref} maxPolarAngle={Math.PI / 2.05} minDistance={0.15} maxDistance={4} />;
}

function Terrain({ pieces }: { pieces: TerrainPiece[] }) {
  return (
    <group>
      {pieces.map((p, i) =>
        p.kind === 'box' ? (
          <mesh
            key={i}
            position={[p.pos.x, p.pos.y, p.pos.z]}
            rotation-z={p.rotZ ?? 0}
            receiveShadow
            castShadow={p.surface !== 'madera' && p.surface !== 'baldosa' && p.surface !== 'alfombra'}
          >
            <boxGeometry args={[p.half.x * 2, p.half.y * 2, p.half.z * 2]} />
            <meshStandardMaterial color={SURFACES[p.surface].color} roughness={p.surface === 'baldosa' ? 0.25 : 0.85} />
          </mesh>
        ) : (
          <mesh key={i} position={[p.pos.x, p.pos.y, p.pos.z]} rotation-x={Math.PI / 2} castShadow receiveShadow>
            <cylinderGeometry args={[p.radius, p.radius, p.halfLength * 2, 16]} />
            <meshStandardMaterial color="#1d1f22" roughness={0.5} />
          </mesh>
        ),
      )}
      {/* Juntas de la baldosa, para que se note el suelo */}
      {Array.from({ length: 6 }, (_, i) => (
        <Line
          key={`b${i}`}
          points={[
            [0.8 + i * 0.1, 0.0005, -1],
            [0.8 + i * 0.1, 0.0005, 1],
          ]}
          color="#b9bfc3"
          lineWidth={1}
        />
      ))}
      {[
        [0.4, 'Madera · μ 0,5'],
        [1.1, 'Baldosa · μ 0,3'],
        [1.7, 'Alfombra · μ 0,9'],
        [2.4, 'Escalón 3 cm · bordillo 4,5 cm · rampa 10°'],
        [2.8, 'Grava'],
      ].map(([x, t]) => (
        <Html key={t as string} position={[x as number, 0.005, -0.93]} center style={{ pointerEvents: 'none' }}>
          <span className="whitespace-nowrap rounded bg-raised-2/85 px-1.5 py-0.5 text-[11px] font-semibold text-ink-dim">{t}</span>
        </Html>
      ))}
    </group>
  );
}

/* ───────────── Robot ───────────── */

const M = {
  plate: new THREE.MeshStandardMaterial({ color: '#2b3035', roughness: 0.6 }),
  pcb: new THREE.MeshStandardMaterial({ color: '#1f6f43', roughness: 0.5 }),
  pcbBlue: new THREE.MeshStandardMaterial({ color: '#1e4f8f', roughness: 0.5 }),
  metal: new THREE.MeshStandardMaterial({ color: '#c9ced3', metalness: 0.8, roughness: 0.3 }),
  alu: new THREE.MeshStandardMaterial({ color: '#b8bec4', metalness: 0.6, roughness: 0.35 }),
  servo: new THREE.MeshStandardMaterial({ color: '#16181a', roughness: 0.5 }),
  battery: new THREE.MeshStandardMaterial({ color: '#5b6066', roughness: 0.4 }),
  eyeFace: new THREE.MeshStandardMaterial({ color: '#2a2d30', roughness: 0.8 }),
};

/** Aplica una pose (posición y cuaternión) de la física a un objeto de three.js. */
function apply(o: THREE.Object3D | null, pose: { p: { x: number; y: number; z: number }; q: { x: number; y: number; z: number; w: number } }) {
  if (!o) return;
  o.position.set(pose.p.x, pose.p.y, pose.p.z);
  o.quaternion.set(pose.q.x, pose.q.y, pose.q.z, pose.q.w);
}

function Robot({ shared }: { shared: React.RefObject<Shared> }) {
  const body = useRef<THREE.Group>(null);
  const parts = useRef<(THREE.Group | null)[]>([]);
  const feet = useMemo(() => Array.from({ length: 6 }, () => new THREE.MeshStandardMaterial({ color: '#111', roughness: 0.9 })), []);
  useFrame(() => {
    const s = shared.current.state;
    if (!s) return;
    apply(body.current, s.body);
    s.legs.forEach((l, i) => {
      apply(parts.current[i * 3], l.coxa);
      apply(parts.current[i * 3 + 1], l.femur);
      apply(parts.current[i * 3 + 2], l.tibia);
      feet[i].color.set(s.contacts[i] ? '#1f8a4c' : '#111');
    });
  });
  const segs: [number, number][] = [
    [LEG.coxa, 0.012],
    [LEG.femur, 0.01],
    [LEG.tibia, 0.007],
  ];
  return (
    <group>
      <group ref={body}>
        <mesh material={M.plate} castShadow>
          <boxGeometry args={[BODY.length, BODY.height * 0.45, BODY.width]} />
        </mesh>
        {/* ESP32 DevKit en el centro, con su blindaje metálico */}
        <mesh material={M.pcb} position={[0.005, BODY.height * 0.25, 0]} castShadow>
          <boxGeometry args={[0.052, 0.003, 0.028]} />
        </mesh>
        <mesh material={M.metal} position={[0.018, BODY.height * 0.25 + 0.003, 0]}>
          <boxGeometry args={[0.018, 0.003, 0.016]} />
        </mesh>
        {/* Dos PCA9685 (azules) a los lados y la batería LiPo 2S detrás */}
        {[-1, 1].map((sd) => (
          <mesh key={sd} material={M.pcbBlue} position={[0.0, BODY.height * 0.25, sd * 0.038]} castShadow>
            <boxGeometry args={[0.062, 0.003, 0.025]} />
          </mesh>
        ))}
        <mesh material={M.battery} position={[-0.06, BODY.height * 0.3, 0]} castShadow>
          <boxGeometry args={[0.045, 0.018, 0.034]} />
        </mesh>
        {/* Ojos: dos HC-SR04 girados ±10° */}
        {[-1, 1].map((sd) => (
          <group key={sd} position={[BODY.length / 2 + 0.006, 0.012, sd * 0.025]} rotation-y={(-sd * 10 * Math.PI) / 180}>
            <mesh material={M.metal} rotation-z={Math.PI / 2} castShadow>
              <cylinderGeometry args={[0.009, 0.009, 0.012, 20]} />
            </mesh>
            <mesh material={M.eyeFace} position={[0.0062, 0, 0]} rotation-z={Math.PI / 2}>
              <cylinderGeometry args={[0.0075, 0.0075, 0.001, 20]} />
            </mesh>
          </group>
        ))}
      </group>
      {LEG_NAMES.map((_, i) =>
        segs.map(([len, th], k) => (
          <group key={`${i}-${k}`} ref={(g) => (parts.current[i * 3 + k] = g)}>
            <mesh material={M.alu} castShadow>
              <boxGeometry args={[len, th, th]} />
            </mesh>
            {/* Servo en el extremo de la articulación */}
            <mesh material={M.servo} position={[-len / 2, 0, 0]} castShadow>
              <boxGeometry args={[0.012, 0.022, 0.023]} />
            </mesh>
            {k === 2 && (
              <mesh material={feet[i]} position={[len / 2, 0, 0]} castShadow>
                <sphereGeometry args={[LEG.footRadius, 14, 10]} />
              </mesh>
            )}
          </group>
        )),
      )}
    </group>
  );
}

/** Lo que mide cada ojo: la línea hasta el obstáculo (roja si está a menos de 25 cm). */
function EyeBeams({ shared }: { shared: React.RefObject<Shared> }) {
  const [, force] = useState(0);
  useFrame(() => force((k) => (k + 1) % 1000));
  const s = shared.current.state;
  if (!s) return null;
  const t = s.tof;
  const td = t.distance ?? 0.4;
  const tEnd: [number, number, number] = [t.origin.x + t.dir.x * td, t.origin.y + t.dir.y * td, t.origin.z + t.dir.z * td];
  return (
    <>
      {/* Láser del VL53L0X (morado) */}
      <Line points={[[t.origin.x, t.origin.y, t.origin.z], tEnd]} color="#6a3fb5" lineWidth={1.5} dashed={t.distance == null} dashSize={0.02} gapSize={0.015} />
      {t.distance != null && (
        <mesh position={tEnd}>
          <sphereGeometry args={[0.005, 10, 8]} />
          <meshBasicMaterial color="#6a3fb5" />
        </mesh>
      )}
      {s.eyes.map((e, i) => {
        const d = e.distance ?? 0.6;
        const end: [number, number, number] = [e.origin.x + e.dir.x * d, e.origin.y + e.dir.y * d, e.origin.z + e.dir.z * d];
        const color = e.distance == null ? '#9aa5a4' : e.distance < 0.25 ? '#c3352a' : '#08788a';
        return (
          <group key={i}>
            <Line
              points={[[e.origin.x, e.origin.y, e.origin.z], end]}
              color={color}
              lineWidth={1.5}
              dashed={e.distance == null}
              dashSize={0.02}
              gapSize={0.015}
            />
            {e.distance != null && (
              <mesh position={end}>
                <sphereGeometry args={[0.006, 10, 8]} />
                <meshBasicMaterial color={color} />
              </mesh>
            )}
          </group>
        );
      })}
    </>
  );
}

/* ───────────── Panel ───────────── */

function Telemetry({ shared, control, gait }: { shared: Shared; control: ControlMode; gait: GaitMode }) {
  const s = shared.state;
  if (!s) return <p className="text-ink-faint">Arrancando…</p>;
  const h = shared.history;
  const speed = h.length > 2 ? Math.hypot(h[h.length - 1].x - h[0].x, h[h.length - 1].z - h[0].z) / Math.max(1e-3, h[h.length - 1].t - h[0].t) : 0;
  const surf = SURFACES[s.under?.surface ?? surfaceAt(s.body.p.x)];
  const sat = s.servos.flat().filter((x) => x.saturated).length;
  const g = GAITS[gait].params;
  return (
    <div className="space-y-4">
      <section>
        <h3 className="label mb-1">Qué decide el ESP32</h3>
        <p className={`rounded px-2 py-1 font-semibold ${s.flipped ? 'bg-fault-soft text-fault' : 'bg-probe-soft text-probe'}`}>
          {shared.decision?.reason ?? '—'}
        </p>
        <p className="mt-1 text-ink-dim">
          Orden: avanzar {cm(shared.decision?.cmd.vx ?? 0)} cm/s, girar {deg(shared.decision?.cmd.turn ?? 0)}°/s.{' '}
          {control === 'explorar' && 'Reglas: < 25 cm gira en el sitio; < 50 cm avanza despacio abriéndose; si no, adelante.'}
        </p>
      </section>

      <section>
        <h3 className="label mb-1">Ojos (2 × HC-SR04)</h3>
        <div className="grid grid-cols-2 gap-2">
          {s.eyes.map((e, i) => (
            <div key={i} className="rounded border border-seam p-1.5">
              <div className="text-[11px] text-ink-faint">{i === 0 ? 'Izquierdo (−10°)' : 'Derecho (+10°)'}</div>
              <div className={`font-mono text-[15px] ${e.distance != null && e.distance < 0.25 ? 'text-fault' : ''}`}>
                {e.distance == null ? 'sin eco' : `${cm(e.distance)} cm`}
              </div>
            </div>
          ))}
        </div>
        <p className="mt-1 text-[11.5px] text-ink-faint">
          Miran al frente a 9 cm del suelo con un cono de 15°: ven paredes y obstáculos altos, no el cable ni un escalón bajo. Para eso está el sensor de suelo.
        </p>
      </section>

      <FloorSensor s={s} />

      <section>
        <h3 className="label mb-1">Verdad del simulador</h3>
        <p className="mb-1 text-[11.5px] text-ink-faint">
          Para comparar: el robot no tiene estos datos (no tiene sensores de contacto en los pies ni sabe sobre qué pieza está). Ningún controlador los usa.
        </p>
        <table className="w-full">
          <tbody className="font-mono">
            <Row k="Velocidad" v={`${cm(speed)} cm/s`} />
            <Row k="Chasis sobre lo que pisa" v={s.under ? `${cm(s.under.clearance)} cm (pedida ${cm(g.height + LEG.footRadius)})` : '—'} />
            <Row k="Inclinación real" v={`${deg(s.tilt)}°${s.flipped ? ' · VOLCADO' : ''}`} />
            <Row k="Debajo" v={`${s.under?.name ?? '—'} · μ ${surf.mu.toString().replace('.', ',')}`} />
            <Row k="Pies apoyados (contactos reales)" v={`${s.contacts.filter(Boolean).length} de 6`} />
            <Row k="Tiempo" v={`${s.t.toFixed(1).replace('.', ',')} s`} />
          </tbody>
        </table>
      </section>

      {control !== 'firmware' && <LocomotionPanel s={s} out={shared.supOut} advanced={shared.advanced} />}

      <section>
        <h3 className="label mb-1">Servos (18 × MG90S, por 2 × PCA9685)</h3>
        <p className="mb-1 text-[11.5px] text-ink-dim">
          Ángulo medido y par (barra; máx. {(SERVO.torque / (9.81 * 0.01)).toFixed(1).replace('.', ',')} kg·cm). En rojo, saturado: el servo no tiene fuerza
          para llegar. {sat > 0 && <b className="text-fault">{sat} saturados ahora.</b>}
        </p>
        <table className="w-full text-[11.5px]">
          <thead>
            <tr className="text-left text-ink-faint">
              <th className="font-normal">Pata</th>
              <th className="font-normal">Cadera</th>
              <th className="font-normal">Fémur</th>
              <th className="font-normal">Tibia</th>
            </tr>
          </thead>
          <tbody>
            {s.servos.map((leg, i) => (
              <tr key={i}>
                <td className="pr-1 text-ink-dim">
                  {LEG_NAMES[i]} <span className={s.contacts[i] ? 'text-cont' : 'text-ink-faint'}>{s.contacts[i] ? '●' : '○'}</span>
                </td>
                {leg.map((x, k) => (
                  <td key={k} className="py-0.5 pr-1">
                    <div className="font-mono">{deg(x.angle)}°</div>
                    <div className="h-1.5 rounded-sm bg-raised">
                      <div
                        className="h-full rounded-sm"
                        style={{ width: `${Math.min(100, (Math.abs(x.torque) / SERVO.torque) * 100)}%`, background: x.saturated ? '#c3352a' : '#08788a' }}
                      />
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {control === 'firmware' ? <FirmwarePanel fw={shared.fw} /> : <AiPanel shared={shared} control={control} />}
      <PlatformPanel s={s} />
    </div>
  );
}

/** El firmware del ESP32: estado, lo que imprime, los pulsos de los PCA9685 y el código. */
function FirmwarePanel({ fw }: { fw: FirmwareLive }) {
  const l = fw.last;
  const legs = ['Del. izq.', 'Media izq.', 'Tras. izq.', 'Del. der.', 'Media der.', 'Tras. der.'];
  return (
    <section className="space-y-2 rounded border border-[#1f6f43]/30 bg-[#eaf4ee] p-2">
      <h3 className="label">Firmware del ESP32 (Arduino C++)</h3>
      <p className={fw.status === 'error' ? 'text-fault' : 'text-ink-dim'}>
        <b className="text-ink">{fw.status}</b> · {fw.message}
        {fw.behind > 200 && (
          <span className="text-amber"> · la simulación va {(fw.behind / 1000).toFixed(1).replace('.', ',')} s por detrás del tiempo real</span>
        )}
      </p>
      {l && (
        <table className="w-full text-[11.5px]">
          <tbody className="font-mono">
            <Row k="Etapa" v={l.etapa} />
            <Row k="Marcha" v={l.marcha === 'terreno' ? 'terreno difícil' : 'normal'} />
            <Row k="Láser (VL53L0X)" v={l.laser_mm < 0 ? 'fuera de rango' : `${l.laser_mm} mm`} />
            <Row k="Altura delante" v={l.altura_cm < 0 ? '—' : `${l.altura_cm.toFixed(1).replace('.', ',')} cm`} />
            <Row k="Ojos" v={`${l.ojos_cm[0]} / ${l.ojos_cm[1]} cm`} />
            <Row
              k="Última decisión"
              v={
                l.decision
                  ? `${l.decision} (vio ${l.vista_cm.toFixed(1).replace('.', ',')} cm; P normal ${Math.round(l.p_normal * 100)} %, terreno ${Math.round(l.p_terreno * 100)} %)`
                  : '—'
              }
            />
          </tbody>
        </table>
      )}
      <div>
        <h4 className="text-[12px] font-semibold">Pulsos de los PCA9685 (µs, a 50 Hz)</h4>
        <table className="w-full text-[11px]">
          <thead>
            <tr className="text-left text-ink-faint">
              <th className="font-normal">Pata (canales)</th>
              <th className="font-normal">Cadera</th>
              <th className="font-normal">Fémur</th>
              <th className="font-normal">Tibia</th>
            </tr>
          </thead>
          <tbody className="font-mono">
            {legs.map((name, i) => {
              const id = i < 3 ? 'pca-izq' : 'pca-der';
              const base = 3 * (i % 3);
              return (
                <tr key={i}>
                  <td className="font-sans text-ink-dim">
                    {name}{' '}
                    <span className="text-ink-faint">
                      (0x{(i < 3 ? PCA_LEFT : PCA_RIGHT).toString(16)}: {base}–{base + 2})
                    </span>
                  </td>
                  {[0, 1, 2].map((k) => {
                    const us = fw.pulses[id]?.[base + k];
                    return <td key={k}>{us == null ? '—' : Math.round(us)}</td>;
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div>
        <h4 className="text-[12px] font-semibold">Consola serie (115200 baudios)</h4>
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-[#10201a] p-1.5 text-[10.5px] leading-snug text-[#b9f0cf]">
          {fw.lines.slice(-14).join('\n') || '…'}
        </pre>
      </div>
      <details>
        <summary className="cursor-pointer text-[12px] font-semibold">Código del firmware y cableado</summary>
        <p className="mt-1 text-[11.5px] text-ink-dim">
          I2C en GPIO{PINS.sda} (SDA) y GPIO{PINS.scl} (SCL): PCA9685 0x40 y 0x41, MPU6050 0x68 y VL53L0X 0x29. Ojos HC-SR04: TRIG {PINS.trigL} / ECHO{' '}
          {PINS.echoL} y TRIG {PINS.trigR} / ECHO {PINS.echoR}. Se puede abrir en el editor del laboratorio: Código → ejemplo «Robótica: robot araña».
        </p>
        <pre className="mt-1 max-h-72 overflow-auto rounded bg-raised p-1.5 text-[10.5px] leading-snug">{SPIDER_INO}</pre>
      </details>
    </section>
  );
}

/** Locomoción: patrón, supervisor, estabilidad y cada pata (fase, interruptor, suelo). */
function LocomotionPanel({ s, out, advanced }: { s: SpiderState; out: SupervisorOutput | null; advanced: boolean }) {
  const pat = s.gait.pattern ?? 'tripode';
  const stageColor = out?.stage === 'recuperación' ? 'text-fault' : out?.stage === 'borde' ? 'text-amber' : 'text-cont';
  return (
    <section>
      <h3 className="label mb-1">Locomoción</h3>
      <p className="text-ink-dim">
        Patrón <b className="text-ink">{PATTERNS[pat].label}</b> ({Math.round(PATTERNS[pat].duty * 6)} patas apoyadas de 6)
        {out ? <> · {out.why}</> : ' · elegido a mano'}
      </p>
      {advanced && out ? (
        <table className="mt-1 w-full">
          <tbody className="font-mono">
            <tr>
              <td className="py-0.5 pr-2 font-sans text-ink-dim">Supervisor</td>
              <td className={`py-0.5 ${stageColor}`}>{out.stage}</td>
            </tr>
            <Row k="Margen de estabilidad" v={Number.isFinite(out.margin) ? `${cm(out.margin)} cm` : 'sin apoyo'} />
            <Row k="Inclinación (IMU)" v={out.tilt == null ? '—' : `${deg(out.tilt)}°`} />
            <Row k="Rugosidad delante (σ)" v={`${cm(out.roughness)} cm`} />
            <Row k="Giro medido / pedido" v={`${out.yawRate == null ? '—' : deg(out.yawRate)} / ${deg(out.cmd.turn)} °/s`} />
            <Row k="Cuerpo seguido al terreno" v={s.adaptive ? `${cm(s.adaptive.bodyShift)} cm` : '—'} />
          </tbody>
        </table>
      ) : (
        <p className="text-[11.5px] text-ink-faint">Sin pies adaptativos ni reflejos: la marcha va a ciegas, como antes.</p>
      )}
      <table className="mt-1 w-full text-[11.5px]">
        <thead>
          <tr className="text-left text-ink-faint">
            <th className="font-normal">Pata</th>
            <th className="font-normal">Fase</th>
            <th className="font-normal">Interruptor</th>
            <th className="font-normal">Suelo bajo el pie</th>
          </tr>
        </thead>
        <tbody>
          {LEG_NAMES.map((name, i) => {
            const lost = s.adaptive?.supportLost[i];
            return (
              <tr key={i}>
                <td className="pr-1 text-ink-dim">{name}</td>
                <td>{inStance(i, s.phase, s.gait) ? 'apoyo' : 'vuelo'}</td>
                <td className={s.contacts[i] ? 'text-cont' : 'text-ink-faint'}>{s.contacts[i] ? 'cerrado' : 'abierto'}</td>
                <td className={`font-mono ${lost ? 'text-fault' : ''}`}>
                  {s.adaptive ? (lost ? 'SIN APOYO' : `${s.adaptive.offset[i] >= 0 ? '+' : ''}${cm(s.adaptive.offset[i])} cm`) : '—'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {(out?.faults.length ?? 0) > 0 && (
        <ul className="mt-1 space-y-0.5 text-[11.5px]">
          {out!.faults.map((f, i) => (
            <li key={i} className={f.level === 'fallo' ? 'text-fault' : 'text-amber'}>
              {f.subsystem}: {f.message}
            </li>
          ))}
        </ul>
      )}
      {s.limbConflicts > 0 && <p className="text-[11.5px] text-amber">Patas vecinas demasiado cerca: separadas {s.limbConflicts} vez(es) en este ciclo.</p>}
    </section>
  );
}

/**
 * La plataforma activa tal como la ve el núcleo de inteligencia: sus capacidades (con la fuente de
 * cada valor), los sensores que declara y sus diagnósticos. Es lo que usará la navegación.
 */
function PlatformPanel({ s }: { s: SpiderState }) {
  const caps = useMemo(() => hexapodCapabilities(MODEL), []);
  const tiltImu = tiltOf(hexapodFrame(s), HEXAPOD_SENSORS);
  const fmt = (k: keyof RobotCapabilities) => {
    const c = caps[k] as { value: number | boolean | null };
    if (c.value == null) return 'desconocido';
    if (typeof c.value === 'boolean') return c.value ? 'sí' : 'no';
    if (k === 'maxSlope') return `${Math.round((c.value * 180) / Math.PI)}°`;
    if (k === 'maxSpeed') return `${cm(c.value)} cm/s`;
    return `${cm(c.value)} cm`;
  };
  const rows: [keyof RobotCapabilities, string][] = [
    ['maxObstacleHeight', 'Obstáculo máximo'],
    ['maxSlope', 'Pendiente máxima'],
    ['minPassageWidth', 'Ancho mínimo de paso'],
    ['turnRadius', 'Radio de giro'],
    ['maxSpeed', 'Velocidad máxima'],
    ['frontReach', 'Alcance delantero'],
    ['lateral', 'Desplazamiento lateral'],
    ['selfRighting', 'Se levanta si vuelca'],
    ['payload', 'Carga útil'],
    ['power', 'Consumo'],
  ];
  return (
    <section className="rounded border border-seam p-2">
      <h3 className="label mb-1">Plataforma activa: {caps.platform}</h3>
      <p className="mb-1 text-[11.5px] text-ink-dim">
        Lo que el núcleo de inteligencia sabe del robot. La navegación elegirá rutas con estas capacidades, sin saber que tiene patas. Pasa el ratón por un
        valor para ver de dónde sale.
      </p>
      <table className="w-full text-[11.5px]">
        <tbody>
          {rows.map(([k, label]) => (
            <tr key={k} title={(caps[k] as { source: string }).source}>
              <td className="py-0.5 pr-2 text-ink-dim">{label}</td>
              <td className={`py-0.5 font-mono ${(caps[k] as { value: unknown }).value == null ? 'text-ink-faint' : ''}`}>{fmt(k)}</td>
            </tr>
          ))}
          <tr>
            <td className="py-0.5 pr-2 text-ink-dim">Modos</td>
            <td className="py-0.5 font-mono">{caps.modes.map((m) => `${m.label} (cuerpo ${cm(m.bodyHeight)} cm)`).join(' · ')}</td>
          </tr>
          <tr>
            <td className="py-0.5 pr-2 text-ink-dim">Inclinación (IMU)</td>
            <td className="py-0.5 font-mono">{tiltImu == null ? '—' : `${deg(tiltImu)}°`}</td>
          </tr>
        </tbody>
      </table>
      <h4 className="mt-2 text-[12px] font-semibold">Sensores declarados</h4>
      <ul className="space-y-0.5 text-[11.5px] text-ink-dim">
        {HEXAPOD_SENSORS.map((sp) => (
          <li key={sp.id} title={`${sp.noise}${sp.blindSpots ? ` · zona ciega: ${sp.blindSpots}` : ''}`}>
            <b className="text-ink">{sp.model}</b> «{sp.id}» · {sp.role}
            {sp.range ? ` · ${cm(sp.range.min)}–${cm(sp.range.max)} cm` : ''} · {sp.rateHz} Hz
          </li>
        ))}
      </ul>
    </section>
  );
}

function FloorSensor({ s }: { s: SpiderState }) {
  const a = senseAhead(s);
  return (
    <section>
      <h3 className="label mb-1">Sensor de suelo (VL53L0X + MPU6050)</h3>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded border border-seam p-1.5">
          <div className="text-[11px] text-ink-faint">Láser (20° abajo)</div>
          <div className="font-mono text-[15px]">{s.tof.distance == null ? 'fuera de rango' : `${cm(s.tof.distance)} cm`}</div>
        </div>
        <div className="rounded border border-seam p-1.5">
          <div className="text-[11px] text-ink-faint">Altura delante (a {a.ahead == null ? '—' : `${cm(a.ahead)} cm`})</div>
          <div className={`font-mono text-[15px] ${(a.height ?? 0) >= 0.03 ? 'text-[#6a3fb5]' : ''}`}>{a.height == null ? '—' : `${cm(a.height)} cm`}</div>
        </div>
      </div>
      <p className="mt-1 text-[11.5px] text-ink-faint">
        Calculada solo con datos de a bordo: la distancia del láser, la inclinación del IMU y los ángulos mandados a los servos (para saber dónde están los pies
        apoyados). En llano da 0,4 ± 0,2 cm; ante un obstáculo, 0,5–1 cm de más.
      </p>
    </section>
  );
}

const STAGE: Record<AiStep['stage'], string> = {
  andando: 'Andando, vigilando el suelo',
  mirando: 'Mirando: cuerpo alto y despacio',
  cruzando: 'Cruzando',
  rodeando: 'Rodeando',
  pared: 'Girando: los ojos ven algo',
  volcado: 'Volcado: parado',
};

/** La IA: qué está haciendo, la última decisión con sus probabilidades y de dónde sale el modelo. */
function AiPanel({ shared, control }: { shared: Shared; control: ControlMode }) {
  const d = shared.aiStep;
  const bench = MODEL.bench ?? [];
  const label = (p: Policy | 'firmware') => (p === 'firmware' ? 'Firmware ESP32 (C++)' : POLICIES[p]);
  const summary = [...(Object.keys(POLICIES) as Policy[]), 'firmware' as const].map((p) => {
    const rs = bench.filter((b) => b[0] === p);
    return {
      p,
      good: rs.filter((b) => b[5]).length,
      n: rs.length,
      pushing: rs.reduce((t, b) => t + b[4], 0),
      sat: rs.length ? rs.reduce((t, b) => t + b[3], 0) / rs.length : 0,
    };
  });
  return (
    <section className="rounded border border-[#6a3fb5]/30 bg-[#f1ecf8] p-2">
      <h3 className="label mb-1">IA: aprendida de {MODEL.trials} pruebas en esta física</h3>
      {control !== 'ia' ? (
        <p className="text-ink-dim">Elige «IA (aprendida)» en Control para verla decidir.</p>
      ) : (
        <>
          <p className="font-semibold text-[#4b2a85]">{d ? STAGE[d.stage] : '—'}</p>
          {d?.last && (
            <div className="mt-1">
              <p className="text-ink-dim">
                Última decisión con un obstáculo de ≈ {cm(d.last.sensed)} cm (lo que vio):{' '}
                <b>{d.last.choice === 'rodear' ? 'rodear' : d.last.choice === 'normal' ? 'marcha normal' : 'terreno difícil'}</b>
              </p>
              <table className="mt-1 w-full text-[11.5px]">
                <thead>
                  <tr className="text-left text-ink-faint">
                    <th className="font-normal">Opción</th>
                    <th className="font-normal">P(pasa)</th>
                    <th className="text-right font-normal">Utilidad</th>
                  </tr>
                </thead>
                <tbody>
                  {(['normal', 'terreno', 'rodear'] as const).map((k) => (
                    <tr key={k} className={d.last!.choice === k ? 'font-semibold' : ''}>
                      <td>{k === 'normal' ? 'Marcha normal' : k === 'terreno' ? 'Terreno difícil' : 'Rodear'}</td>
                      <td>
                        {k === 'rodear' ? (
                          <span className="text-ink-faint">— (siempre se puede)</span>
                        ) : (
                          <div className="flex items-center gap-1">
                            <div className="h-1.5 w-20 rounded-sm bg-raised">
                              <div className="h-full rounded-sm bg-[#6a3fb5]" style={{ width: `${d.last!.p[k] * 100}%` }} />
                            </div>
                            <span className="font-mono">{Math.round(d.last!.p[k] * 100)} %</span>
                          </div>
                        )}
                      </td>
                      <td className="text-right font-mono">{d.last!.utility[k].toFixed(2).replace('.', ',')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-[11px] text-ink-faint">Utilidad = P(pasa) − 0,5 × servos saturados de media con esa marcha; rodear vale 0,4.</p>
            </div>
          )}
        </>
      )}
      <LearnedCurves sensed={control === 'ia' ? (d?.last?.sensed ?? null) : null} />
      <h4 className="mt-2 text-[12px] font-semibold">Comparación en obstáculos nuevos (1–7 cm, 13 alturas)</h4>
      <table className="w-full text-[11.5px]">
        <thead>
          <tr className="text-left text-ink-faint">
            <th className="font-normal">Controlador</th>
            <th className="text-right font-normal">Bien</th>
            <th className="text-right font-normal">Empuja</th>
            <th className="text-right font-normal">Satur.</th>
          </tr>
        </thead>
        <tbody className="font-mono">
          {summary.map((r) => (
            <tr key={r.p} className={r.p === 'ia' ? 'font-semibold text-[#4b2a85]' : ''}>
              <td className="font-sans">{label(r.p)}</td>
              <td className="text-right">
                {r.good}/{r.n}
              </td>
              <td className="text-right">{r.pushing.toFixed(1).replace('.', ',')} s</td>
              <td className="text-right">{Math.round(r.sat * 100)} %</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[11px] leading-snug text-ink-faint">
        «Bien»: lo mejor posible, es decir, cruzar si alguna marcha puede (hasta 4,6 cm) y, si no, rodear sin empujar el canto más de 1 s. «Empuja»: segundos
        empujando el canto, en total. «Satur.»: servos saturados de media. Con la marcha normal, las reglas rodean obstáculos de 3,5–4,5 cm que se podían
        cruzar; con terreno difícil los cruzan, pero empujan los de 6 cm y cansan más los servos. Entrenado el {MODEL.trainedAt} con{' '}
        <code>npm run train:spider</code>.
      </p>
    </section>
  );
}

/** Lo que ha aprendido: P(pasa) según la altura vista, para cada marcha, con las pruebas de las que sale. */
function LearnedCurves({ sensed }: { sensed: number | null }) {
  const W = 320,
    H = 120,
    X = (cmv: number) => 28 + (cmv / 8) * (W - 36),
    Y = (p: number) => 8 + (1 - p) * (H - 28);
  const curve = (g: 'normal' | 'terreno') =>
    Array.from({ length: 81 }, (_, i) => {
      const h = i / 10;
      return `${i ? 'L' : 'M'}${X(h).toFixed(1)},${Y(pSuccess(MODEL.gaits[g], h / 100)).toFixed(1)}`;
    }).join('');
  return (
    <figure className="m-0 mt-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Probabilidad de pasar según la altura vista, por marcha">
        {[0, 2, 4, 6, 8].map((c) => (
          <g key={c}>
            <line x1={X(c)} x2={X(c)} y1={8} y2={H - 20} stroke="#d6dcd7" />
            <text x={X(c)} y={H - 8} fontSize="9" textAnchor="middle" fill="#6b7778">
              {c} cm
            </text>
          </g>
        ))}
        {[0, 0.5, 1].map((p) => (
          <text key={p} x={4} y={Y(p) + 3} fontSize="9" fill="#6b7778">
            {Math.round(p * 100)}%
          </text>
        ))}
        {MODEL.data.map(([h, ok, g], i) => (
          <circle key={i} cx={X(h * 100)} cy={Y(ok) + (g ? 4 : -4)} r={1.8} fill={g ? '#a8680a' : '#08788a'} opacity={0.55} />
        ))}
        <path d={curve('normal')} fill="none" stroke="#08788a" strokeWidth={2} />
        <path d={curve('terreno')} fill="none" stroke="#a8680a" strokeWidth={2} />
        {sensed != null && <line x1={X(sensed * 100)} x2={X(sensed * 100)} y1={8} y2={H - 20} stroke="#6a3fb5" strokeWidth={1.5} strokeDasharray="3 2" />}
      </svg>
      <figcaption className="text-[11px] text-ink-faint">
        P(pasa) según la altura que ve el láser: <span className="text-probe">marcha normal</span> (50 % a{' '}
        {(-MODEL.gaits.normal.a / MODEL.gaits.normal.b).toFixed(1).replace('.', ',')} cm, {Math.round(MODEL.gaits.normal.testAccuracy * 100)} % de aciertos en
        pruebas reservadas) y <span className="text-amber">terreno difícil</span> (50 % a{' '}
        {(-MODEL.gaits.terreno.a / MODEL.gaits.terreno.b).toFixed(1).replace('.', ',')} cm, {Math.round(MODEL.gaits.terreno.testAccuracy * 100)} %). Puntos: las
        pruebas (arriba pasó, abajo no). En morado, lo que acaba de ver.
      </figcaption>
    </figure>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => (
  <tr>
    <td className="py-0.5 pr-2 font-sans text-ink-dim">{k}</td>
    <td className="py-0.5">{v}</td>
  </tr>
);

function ManualPad({ keys }: { keys: Set<string> }) {
  const btn = (k: string, t: string, label: string) => (
    <button
      className="key h-9 w-9 select-none text-[15px]"
      aria-label={label}
      onPointerDown={() => keys.add(k)}
      onPointerUp={() => keys.delete(k)}
      onPointerLeave={() => keys.delete(k)}
    >
      {t}
    </button>
  );
  return (
    <div className="absolute right-3 top-3 grid grid-cols-3 gap-1 rounded bg-raised-2/90 p-1.5">
      <span />
      {btn('arrowup', '↑', 'Avanzar')}
      <span />
      {btn('arrowleft', '↺', 'Girar a la izquierda')}
      {btn('arrowdown', '↓', 'Retroceder')}
      {btn('arrowright', '↻', 'Girar a la derecha')}
      {btn('q', '⇠', 'De lado a la izquierda')}
      <span />
      {btn('e', '⇢', 'De lado a la derecha')}
    </div>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex items-center gap-1.5" role="radiogroup" aria-label={label}>
      <span className="text-[12px] text-ink-faint">{label}</span>
      <div className="flex overflow-hidden rounded border border-seam-strong">
        {options.map(([v, t]) => (
          <button
            key={v}
            role="radio"
            aria-checked={value === v}
            onClick={() => onChange(v)}
            className={`px-2 py-0.5 text-[12.5px] ${value === v ? 'bg-probe text-white' : 'bg-raised text-ink-dim hover:text-ink'}`}
          >
            {t}
          </button>
        ))}
      </div>
    </div>
  );
}
