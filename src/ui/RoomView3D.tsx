/**
 * Vista 3D de la sala con dos cámaras sincronizadas:
 *   - Cámara 1, «lo que pasa»: el cuerpo real (adulto, niño o perro) caminando o quieto.
 *   - Cámara 2, «lo que dicen los datos»: la mancha de la tomografía por vóxeles y una figura
 *     reconstruida SOLO con lo estimado (posición, altura, clase y si se mueve o está quieto).
 * Debajo, los números: cociente de enlaces altos/bajos, altura, clase, movimiento, enlaces
 * cercanos y el experimento. Modelo: src/net/csi3d.ts.
 */
import { Html, Line, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState, type ElementRef } from 'react';
import * as THREE from 'three';
import {
  arrivalTime,
  bodyAt,
  Estimator3,
  evaluate3,
  links3,
  Meter3,
  NODES3,
  RATE3,
  ROOM3,
  ROUTER3,
  SPECIES,
  PROFILE_BANDS,
  SHADOW_GRID,
  shadowStrength,
  SPOTS,
  WANDER,
  Z3_DETECT,
  type Activity,
  type Guess,
  type Body,
  type P3,
  type Result3,
  type Species,
  type Spot,
} from '../net/csi3d';

/** Sala (x, y en planta; z altura) → escena de three.js (y hacia arriba, centrada). */
const v3 = (p: P3): [number, number, number] => [p.x - ROOM3.w / 2, p.z, p.y - ROOM3.d / 2];
const zColor = (z: number) => (z >= Z3_DETECT ? '#c3352a' : z >= Z3_DETECT / 2 ? '#d99a2b' : '#9aa5a4');
const SPECIES_LIST = Object.keys(SPECIES) as Species[];
const NAME: Record<Guess, string> = { adulto: 'Adulto', niño: 'Niño', perro: 'Perro', pequeño: 'Pequeño (niño o perro)' };
const perMin = (hz: number) => Math.round(hz * 60);
/**
 * Altura que se puede afirmar. El cociente r separa bien adulto de «pequeño», pero dentro de lo
 * pequeño un niño y un perro dan cocientes que se solapan: ahí solo se puede dar el intervalo.
 */
const SMALL_RANGE: [number, number] = [0.6, 1.2];
const heightLabel = (est: { species: Guess | null; height: number | null }) =>
  est.height == null ? '—' : est.species === 'pequeño' ? '0,6–1,2 m' : `≈ ${est.height.toFixed(2).replace('.', ',')} m`;
/** Altura para dibujar la figura: en «pequeño», dentro del intervalo posible. */
const drawHeight = (est: { species: Guess | null; height: number | null }) =>
  est.species === 'pequeño' ? Math.min(SMALL_RANGE[1], Math.max(SMALL_RANGE[0], est.height ?? 0.9)) : (est.height ?? 1);

interface Live {
  t: number;
  t0: number;
  body: Body;
  z: number[];
  /** Atenuación del RSSI de cada enlace (dB) y su ruido en vacío. */
  drops: { drop: number; sigma: number }[];
  est: ReturnType<Estimator3['update']> | null;
  /**
   * Lo que se dibuja de la estimación: sigue a la posición estimada sin saltos (las estimaciones
   * llegan 2 veces por segundo) y mira hacia donde se mueve la estimación, no el cuerpo real.
   */
  shown: { x: number; y: number; heading: number } | null;
}

/** Simulación en vivo: un medidor por enlace y el estimador; se reinicia al cambiar la escena. */
function useSim3(species: Species, activity: Activity, spot: Spot, nodes: number, paused: boolean) {
  const links = useMemo(() => links3(nodes), [nodes]);
  const meters = useMemo(() => {
    const m = links.map((l, i) => new Meter3(l, 17 + i * 7919));
    m.forEach((x) => x.calibrate());
    return m;
  }, [links]);
  // Un estimador nuevo por escena: es otro cuerpo al que seguir.
  const estimator = useMemo(() => new Estimator3(links), [links, species, activity, spot]);
  const live = useRef<Live>({ t: 50, t0: 50, body: bodyAt(species, 50), z: links.map(() => 0), drops: [], est: null, shown: null });
  useEffect(() => {
    live.current.t0 = live.current.t;
    live.current.est = null;
    live.current.shown = null;
  }, [estimator]);
  const [, tick] = useState(0);
  useEffect(() => {
    if (paused) return;
    let n = 0;
    const id = window.setInterval(() => {
      const L = live.current;
      L.t += 1 / RATE3;
      L.body = bodyAt(species, L.t, activity, spot, L.t0);
      L.z = meters.map((m) => m.step(L.body, L.t));
      estimator.push(meters.map((m) => m.raw));
      L.drops = meters.map((m) => ({ drop: m.drop, sigma: m.dropSigma }));
      // Dos estimaciones por segundo, como en el experimento.
      if (n++ % (RATE3 / 2) === 0)
        L.est = estimator.update(
          L.z,
          meters.map((m) => m.moving),
          L.drops,
        );
      const ep = L.est?.pos;
      if (!ep) L.shown = null;
      else if (!L.shown) L.shown = { ...ep, heading: 0 };
      else {
        const dx = ep.x - L.shown.x,
          dy = ep.y - L.shown.y;
        if (L.est?.moving !== false && Math.hypot(dx, dy) > 0.08) L.shown.heading = Math.atan2(dy, dx);
        L.shown.x += 0.2 * dx;
        L.shown.y += 0.2 * dy;
      }
      tick((k) => k + 1);
    }, 1000 / RATE3);
    return () => window.clearInterval(id);
  }, [meters, estimator, species, activity, spot, paused]);
  return { links, live: live.current };
}

export function Room3D({ paused }: { paused: boolean }) {
  const [species, setSpecies] = useState<Species>('perro');
  const [activity, setActivity] = useState<Activity>('quieto');
  const [spot, setSpot] = useState<Spot>('centro');
  const [nodes, setNodes] = useState(8);
  const [draw, setDraw] = useState<'ambos' | 'figura' | 'datos'>('ambos');
  const { links, live } = useSim3(species, activity, spot, nodes, paused);
  const cam = useMemo(() => ({ pos: new THREE.Vector3(5.6, 4.2, 6.4), target: new THREE.Vector3(0, 0.7, 0), owner: '', v: 0 }), []);
  const est = live.est;
  const since = live.t - live.t0;
  const phase =
    activity === 'camina'
      ? 'caminando por la sala'
      : since < WANDER
        ? `1/3 · entra y da una vuelta (${Math.ceil(WANDER - since)} s)`
        : live.body.moving !== false
          ? '2/3 · va hacia el sitio'
          : `3/3 · quieto, respirando ${perMin(SPECIES[species].breathHz)}/min`;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-seam px-4 py-2">
        <Choice label="Quién" value={species} options={SPECIES_LIST.map((s) => [s, NAME[s]])} onChange={setSpecies} />
        <Choice
          label="Qué hace"
          value={activity}
          options={[
            ['camina', 'Camina'],
            ['quieto', 'Entra y se queda quieto'],
          ]}
          onChange={setActivity}
        />
        {activity === 'quieto' && (
          <Choice label="Dónde" value={spot} options={(Object.keys(SPOTS) as Spot[]).map((k) => [k, SPOTS[k].label])} onChange={setSpot} />
        )}
        <Choice label="ESP32" value={nodes} options={[4, 6, 8].map((n) => [n, String(n)])} onChange={setNodes} />
        <Choice
          label="Cámara 2"
          value={draw}
          options={[
            ['ambos', 'Datos y figura'],
            ['datos', 'Solo datos'],
            ['figura', 'Solo figura'],
          ]}
          onChange={setDraw}
        />
      </div>

      <div className="grid shrink-0 grid-cols-1 gap-3 p-3 md:grid-cols-2">
        <CameraPanel title="Cámara 1 · Lo que pasa" note="El cuerpo real (simulado). El anillo discontinuo es dónde lo ubican los datos, para comparar.">
          <Canvas camera={{ position: cam.pos.toArray(), fov: 42 }} dpr={[1, 2]}>
            <Stage links={links} z={live.z} cam={cam} id="real" plain />
            <Figure body={live.body} t={live.t} material={realMat} />
            {live.shown && est?.spread != null && <Ring pos={live.shown} radius={est.spread} dashed label="datos" />}
          </Canvas>
          <Badge tone="amber">
            {NAME[species]} · {phase}
          </Badge>
        </CameraPanel>
        <CameraPanel
          title="Cámara 2 · Lo que dicen los datos"
          note="Solo lo que miden los ESP32: la nube de dónde puede estar, la alteración por alturas y la figura que se deduce."
        >
          <Canvas camera={{ position: cam.pos.toArray(), fov: 42 }} dpr={[1, 2]}>
            <Stage
              links={links}
              z={live.z}
              cam={cam}
              id="datos"
              hot={est?.locate === 'sombra' ? live.drops.map((d) => shadowStrength(d.drop, d.sigma) > 0) : undefined}
            />
            {draw !== 'figura' && est?.cloud && <CloudFloor cloud={est.cloud} />}
            {draw !== 'figura' && live.shown && est?.profile && <DataColumn pos={live.shown} profile={est.profile} />}
            {live.shown && est?.spread != null && (
              <Ring
                pos={live.shown}
                radius={est.spread}
                dashed={est.locate === 'mantenida'}
                label={est.height != null && est.species ? heightLabel(est) : '¿altura?'}
                labelZ={est.height != null && est.species ? drawHeight(est) : 1}
              />
            )}
            {draw !== 'datos' &&
              live.shown &&
              est?.height != null &&
              est.species &&
              (est.species === 'pequeño' ? (
                <Neutral pos={live.shown} height={drawHeight(est)} t={live.t} moving={est.moving !== false} />
              ) : (
                <Figure
                  body={{ species: est.species, x: live.shown.x, y: live.shown.y, heading: live.shown.heading, moving: est.moving !== false }}
                  t={live.t}
                  material={dataMat}
                  height={est.height}
                  breathHz={est.breathHz ?? undefined}
                />
              ))}
          </Canvas>
          <Badge tone="teal">{dataSays(est)}</Badge>
          <Legend est={est} />
        </CameraPanel>
      </div>

      <div className="grid gap-5 px-4 pb-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div className="space-y-4">
          <Evidence est={est} species={species} body={live.body} />
          <Experiment3 />
        </div>
        <LinkBars links={links} z={live.z} drops={live.drops} body={live.body} />
      </div>
    </div>
  );
}

function CameraPanel({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <figure className="m-0 flex flex-col">
      <figcaption className="mb-1 flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-semibold">{title}</span>
        <span className="text-[11.5px] text-ink-faint">{note}</span>
      </figcaption>
      <div className="relative h-[44vh] min-h-[300px] overflow-hidden rounded border border-seam-strong bg-raised-2">{children}</div>
    </figure>
  );
}

const Badge = ({ tone, children }: { tone: 'amber' | 'teal'; children: React.ReactNode }) => (
  <span
    className={`pointer-events-none absolute left-2 top-2 rounded px-2 py-0.5 text-[12px] font-semibold ${tone === 'amber' ? 'bg-amber-soft text-amber' : 'bg-probe-soft text-probe'}`}
  >
    {children}
  </span>
);

function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex items-center gap-1.5" role="radiogroup" aria-label={label}>
      <span className="text-[12px] text-ink-faint">{label}</span>
      <div className="flex overflow-hidden rounded border border-seam-strong">
        {options.map(([v, t]) => (
          <button
            key={String(v)}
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

/* ───────────── Escena común y cámaras sincronizadas ───────────── */

type CamState = { pos: THREE.Vector3; target: THREE.Vector3; owner: string; v: number };

/** Controles de órbita que comparten posición y objetivo entre las dos cámaras. */
function SyncedControls({ cam, id }: { cam: CamState; id: string }) {
  const ref = useRef<ElementRef<typeof OrbitControls>>(null);
  const camera = useThree((s) => s.camera);
  const seen = useRef(-1);
  useFrame(() => {
    const c = ref.current;
    if (!c || cam.owner === id || seen.current === cam.v) return;
    camera.position.copy(cam.pos);
    c.target.copy(cam.target);
    c.update();
    seen.current = cam.v;
  });
  return (
    <OrbitControls
      ref={ref}
      target={cam.target.toArray()}
      maxPolarAngle={Math.PI / 2.05}
      onStart={() => (cam.owner = id)}
      onEnd={() => (cam.owner = '')}
      onChange={() => {
        if (cam.owner !== id || !ref.current) return;
        cam.pos.copy(camera.position);
        cam.target.copy(ref.current.target);
        cam.v++;
        seen.current = cam.v;
      }}
    />
  );
}

const ROOM_EDGES = new THREE.EdgesGeometry(new THREE.BoxGeometry(ROOM3.w, ROOM3.h, ROOM3.d));

/**
 * Sala, dispositivos y enlaces. Los enlaces se colorean por su z de CSI; con `hot` (cuerpo quieto,
 * posición por sombra) solo se resaltan los enlaces cuyo RSSI se atenúa: los que usa la estimación.
 */
function Stage({
  links,
  z,
  cam,
  id,
  hot,
  plain,
}: {
  links: ReturnType<typeof links3>;
  z: number[];
  cam: CamState;
  id: string;
  hot?: boolean[];
  plain?: boolean;
}) {
  const nodes = Math.max(...links.map((l) => Math.max(l.a, l.b))) + 1;
  return (
    <>
      <color attach="background" args={['#f6f7f4']} />
      <ambientLight intensity={0.85} />
      <directionalLight position={[3, 6, 4]} intensity={1.1} />
      <SyncedControls cam={cam} id={id} />
      <mesh rotation-x={-Math.PI / 2}>
        <planeGeometry args={[ROOM3.w, ROOM3.d]} />
        <meshStandardMaterial color="#e7eae5" />
      </mesh>
      <gridHelper args={[ROOM3.w, ROOM3.w, '#c3cbc5', '#d6dcd7']} position={[0, 0.002, 0]} scale={[1, 1, ROOM3.d / ROOM3.w]} />
      <lineSegments geometry={ROOM_EDGES} position={[0, ROOM3.h / 2, 0]}>
        <lineBasicMaterial color="#7a8786" />
      </lineSegments>
      <Device p={ROUTER3} color="#1c2628" size={[0.22, 0.06, 0.15]} label="Router" />
      {NODES3.slice(0, nodes).map((p, i) => (
        <Device key={i} p={p} color="#08788a" size={[0.06, 0.1, 0.03]} label={`${i + 1}`} />
      ))}
      {links.map((l, i) => {
        // En la cámara 1 (plain) los enlaces son solo la red, sin datos.
        if (plain) return <Line key={l.id} points={[v3(l.tx), v3(l.rx)]} color="#9aa5a4" lineWidth={1} transparent opacity={0.35} />;
        const on = hot ? hot[i] : (z[i] ?? 0) >= Z3_DETECT;
        return (
          <Line
            key={l.id}
            points={[v3(l.tx), v3(l.rx)]}
            color={hot ? (on ? '#6a3fb5' : '#9aa5a4') : zColor(z[i] ?? 0)}
            lineWidth={on ? 1.8 : 1}
            transparent
            opacity={on ? 0.8 : hot ? 0.18 : 0.3}
          />
        );
      })}
    </>
  );
}

function Device({ p, color, size, label }: { p: P3; color: string; size: [number, number, number]; label: string }) {
  return (
    <group position={v3(p)}>
      <mesh>
        <boxGeometry args={size} />
        <meshStandardMaterial color={color} />
      </mesh>
      <Html center position={[0, 0.14, 0]} style={{ pointerEvents: 'none' }}>
        <span className="whitespace-nowrap rounded bg-raised-2/85 px-1 text-[10px] font-semibold text-ink">{label}</span>
      </Html>
    </group>
  );
}

const realMat = new THREE.MeshStandardMaterial({ color: '#e0a845', transparent: true, opacity: 0.88, roughness: 0.7 });
const dataMat = new THREE.MeshStandardMaterial({ color: '#08788a', transparent: true, opacity: 0.55, roughness: 0.6, depthWrite: false });

/**
 * Figura de un cuerpo. Con `height`, se escala a esa altura (la estimada). Quieto: sin paso, con
 * el pecho que sube y baja al respirar (exagerado ×6 para que se vea).
 */
function Figure({ body, t, material, height, breathHz }: { body: Body; t: number; material: THREE.Material; height?: number; breathHz?: number }) {
  const bHz = breathHz ?? SPECIES[body.species].breathHz;
  const pos = v3({ x: body.x, y: body.y, z: 0 });
  const rotY = -body.heading;
  const moving = body.moving !== false;
  const gait = moving ? Math.sin(2 * Math.PI * 1.8 * t) : 0;
  if (body.species === 'perro') {
    const k = (height ?? SPECIES.perro.height) / SPECIES.perro.height;
    const breath = moving ? 0 : 1 + 0.06 * Math.sin(2 * Math.PI * bHz * t);
    return (
      <group position={pos} rotation-y={rotY} scale={[k, k, k]}>
        <mesh material={material} position={[0, 0.4, 0]} rotation-z={Math.PI / 2} scale={[1, 1, moving ? 1 : breath]}>
          <capsuleGeometry args={[0.13, 0.45, 6, 12]} />
        </mesh>
        <mesh material={material} position={[0.4, 0.55, 0]}>
          <sphereGeometry args={[0.11, 14, 12]} />
        </mesh>
        <mesh material={material} position={[0.52, 0.52, 0]} rotation-z={Math.PI / 2}>
          <capsuleGeometry args={[0.045, 0.08, 4, 8]} />
        </mesh>
        <mesh material={material} position={[-0.38, 0.5, 0]} rotation-z={moving ? -0.9 + 0.3 * gait : -0.6}>
          <capsuleGeometry args={[0.025, 0.18, 4, 6]} />
        </mesh>
        {[
          [0.22, 0.1],
          [0.22, -0.1],
          [-0.22, 0.1],
          [-0.22, -0.1],
        ].map(([x, z], i) => (
          <mesh key={i} material={material} position={[x + 0.05 * gait * (i % 2 ? 1 : -1), 0.15, z]}>
            <cylinderGeometry args={[0.035, 0.03, 0.3, 8]} />
          </mesh>
        ))}
      </group>
    );
  }
  const H = height ?? SPECIES[body.species].height;
  const s = H / 1.75;
  const breath = moving ? 1 : 1 + 0.05 * Math.sin(2 * Math.PI * bHz * t);
  return (
    <group position={pos} rotation-y={rotY}>
      {[-1, 1].map((side) => (
        <mesh key={side} material={material} position={[0.1 * gait * side * s, 0.42 * s, 0.09 * side * s]} rotation-z={0.25 * gait * side}>
          <capsuleGeometry args={[0.065 * s, 0.6 * s, 4, 10]} />
        </mesh>
      ))}
      <mesh material={material} position={[0, 1.1 * s, 0]} scale={[breath, 1, breath]}>
        <capsuleGeometry args={[0.17 * s, 0.4 * s, 6, 12]} />
      </mesh>
      {[-1, 1].map((side) => (
        <mesh key={side} material={material} position={[-0.08 * gait * side * s, 1.08 * s, 0.24 * side * s]} rotation-z={-0.35 * gait * side}>
          <capsuleGeometry args={[0.045 * s, 0.5 * s, 4, 8]} />
        </mesh>
      ))}
      <mesh material={material} position={[0, 1.6 * s, 0]}>
        <sphereGeometry args={[0.11 * s, 16, 14]} />
      </mesh>
    </group>
  );
}

/** Lo que dicen los datos, en una línea, sin afirmar más de lo que se sabe. */
function dataSays(est: Live['est']) {
  if (!est?.pos) return 'nadie detectado';
  const state = est.moving == null ? '' : est.moving ? ' · se mueve' : ' · quieto';
  if (!est.species || est.height == null) return `alguien${state} · midiendo la altura (hace falta verlo caminar 3 s)`;
  const h = est.species === 'pequeño' ? `· ${heightLabel(est)}` : heightLabel(est);
  let tail = '';
  if (est.moving === false) {
    if (est.breathHz != null) tail = ` · respira ${perMin(est.breathHz)}/min`;
    else if (est.species === 'pequeño') tail = ` · respiración: midiendo (${Math.min(12, Math.floor(est.stillSeconds))}/12 s)`;
    if (est.locate === 'sombra') tail += ' · posición por la sombra';
    else if (est.held) tail += ' · posición de cuando caminaba';
  }
  return `${NAME[est.species].toLowerCase()} ${h}${state}${tail}`;
}

/**
 * Figura neutra para «pequeño»: los datos dicen que hay un cuerpo bajo, pero no si es un niño o
 * un perro. Una columna redondeada de la altura estimada con un «?» encima.
 */
function Neutral({ pos, height, t, moving }: { pos: { x: number; y: number }; height: number; t: number; moving: boolean }) {
  const p = v3({ x: pos.x, y: pos.y, z: 0 });
  const bob = moving ? 0.03 * Math.abs(Math.sin(2 * Math.PI * 1.8 * t)) : 0;
  const r = 0.17;
  return (
    <group position={[p[0], bob, p[2]]}>
      <mesh material={dataMat} position={[0, height / 2, 0]}>
        <capsuleGeometry args={[r, Math.max(0.05, height - 2 * r), 8, 16]} />
      </mesh>
      <Html center position={[0, height + 0.12, 0]} style={{ pointerEvents: 'none' }}>
        <span className="rounded-full bg-probe px-1.5 text-[13px] font-bold text-white">?</span>
      </Html>
    </group>
  );
}

/**
 * Nube de probabilidad en el suelo, como textura con interpolación: más opaca donde es más
 * probable que esté. Es la misma nube de la que sale la posición (su media) y el anillo (su
 * dispersión).
 */
function CloudFloor({ cloud }: { cloud: Float32Array }) {
  const { nx, ny } = SHADOW_GRID;
  const tex = useMemo(() => {
    const t = new THREE.DataTexture(new Uint8Array(nx * ny * 4), nx, ny, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearFilter;
    return t;
  }, [nx, ny]);
  useEffect(() => () => tex.dispose(), [tex]);
  useEffect(() => {
    let m = 0;
    for (const v of cloud) m = Math.max(m, v);
    const d = tex.image.data as Uint8Array;
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const u = m > 0 ? cloud[j * nx + i] / m : 0;
        const o = ((ny - 1 - j) * nx + i) * 4; // fila 0 de la textura = fondo de la sala (y máxima)
        d[o] = Math.round(8 + (106 - 8) * u);
        d[o + 1] = Math.round(120 - 57 * u);
        d[o + 2] = Math.round(138 + 43 * u);
        d[o + 3] = Math.round(230 * Math.pow(u, 0.6));
      }
    tex.needsUpdate = true;
  }, [cloud, tex, nx, ny]);
  return (
    <mesh rotation-x={-Math.PI / 2} position={[0, 0.006, 0]}>
      <planeGeometry args={[ROOM3.w, ROOM3.d]} />
      <meshBasicMaterial map={tex} transparent depthWrite={false} />
    </mesh>
  );
}

/**
 * Silueta de datos: una columna de 4 franjas de altura en la posición estimada. El grosor y el
 * color de cada franja son la alteración de la CSI de los enlaces que pasan cerca a esa altura,
 * medida mientras camina (de ahí sale también la altura). Un adulto la llena entera; un niño,
 * sobre todo abajo.
 */
function DataColumn({ pos, profile }: { pos: { x: number; y: number }; profile: (number | null)[] }) {
  const p = v3({ x: pos.x, y: pos.y, z: 0 });
  return (
    <group position={[p[0], 0, p[2]]}>
      {PROFILE_BANDS.map(([a, b], k) => {
        const v = profile[k];
        if (v == null) return null;
        const r = 0.05 + 0.2 * v;
        const color = v > 0.6 ? '#c3352a' : v > 0.3 ? '#e0714a' : '#f0b07a';
        return (
          <mesh key={k} position={[0, (a + b) / 2, 0]}>
            <cylinderGeometry args={[r, r, (b - a) * 0.9, 24]} />
            <meshStandardMaterial color={color} transparent opacity={0.18 + 0.5 * v} depthWrite={false} />
          </mesh>
        );
      })}
    </group>
  );
}

/** Qué se está dibujando en la cámara 2 y de qué dato sale, en una línea al pie. */
function Legend({ est }: { est: Live['est'] }) {
  if (!est?.pos)
    return (
      <span className="pointer-events-none absolute bottom-2 left-2 right-2 rounded bg-raised-2/90 px-2 py-1 text-[11.5px] leading-snug text-ink-dim">
        Nadie detectado: ningún enlace supera z = 5.
      </span>
    );
  const src =
    est.locate === 'sombra' && est.shadow
      ? `la sombra del RSSI en ${est.shadow.links} enlaces (morados)`
      : est.locate === 'mantenida'
        ? 'nada nuevo: quieto y sin sombra clara, se conserva la de cuando caminaba'
        : 'la tomografía de los enlaces con la CSI alterada (rojos)';
  return (
    <span className="pointer-events-none absolute bottom-2 left-2 right-2 rounded bg-raised-2/90 px-2 py-1 text-[11.5px] leading-snug text-ink-dim">
      <Swatch c="#08788a" /> Nube: dónde puede estar, según {src}. Anillo: ±{est.spread != null ? est.spread.toFixed(2).replace('.', ',') : '—'} m.{' '}
      <Swatch c="#e0714a" /> Columna: alteración de los enlaces cercanos por alturas, medida al caminar.
    </span>
  );
}

const Swatch = ({ c, dashed }: { c: string; dashed?: boolean }) => (
  <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={dashed ? { border: `1.5px dashed ${c}` } : { background: c }} />
);

/** Anillo en el suelo de radio = dispersión de la nube (lo que se sabe de la posición), con etiqueta. */
function Ring({ pos, radius, label, labelZ = 1, dashed }: { pos: { x: number; y: number }; radius: number; label: string; labelZ?: number; dashed?: boolean }) {
  const base = v3({ x: pos.x, y: pos.y, z: 0 });
  const r = Math.min(2, Math.max(0.2, radius));
  const ring = Array.from({ length: 49 }, (_, i) => {
    const a = (i / 48) * 2 * Math.PI;
    return [base[0] + r * Math.cos(a), 0.012, base[2] + r * Math.sin(a)] as [number, number, number];
  });
  return (
    <group>
      <Line points={ring} color="#08788a" lineWidth={2} dashed={dashed} dashSize={0.12} gapSize={0.08} />
      <Html position={[base[0], labelZ + 0.18, base[2]]} center style={{ pointerEvents: 'none' }}>
        <span className="whitespace-nowrap rounded bg-probe px-1.5 py-0.5 font-mono text-[11px] text-white">{label}</span>
      </Html>
    </group>
  );
}

/* ───────────── Números ───────────── */

type Verdict = 'ok' | 'near' | 'bad' | 'wait' | 'na';
const VERDICT: Record<Verdict, [string, string]> = {
  ok: ['✓', 'text-cont'],
  near: ['≈', 'text-amber'],
  bad: ['✗', 'text-fault'],
  wait: ['…', 'text-ink-faint'],
  na: ['', 'text-ink-faint'],
};
const dec = (v: number, d = 2) => v.toFixed(d).replace('.', ',');

/**
 * Del dato a la respuesta: cada pregunta, el número medido que la responde, la regla que se le
 * aplica, la respuesta, lo que pasa de verdad y si coinciden. Así se ve de dónde sale cada cosa
 * que dibuja la cámara 2.
 */
function Evidence({ est, species, body }: { est: Live['est']; species: Species; body: Body }) {
  const realMoving = body.moving !== false;
  const ev = est?.evidence;
  const posErr = est?.pos ? Math.hypot(est.pos.x - body.x, est.pos.y - body.y) : null;
  const small = species !== 'adulto';
  const rows: { q: string; data: React.ReactNode; rule: string; answer: React.ReactNode; real: React.ReactNode; v: Verdict }[] = [];

  rows.push({
    q: '¿Hay alguien?',
    data: ev ? `${ev.altered} de ${ev.total} enlaces con la CSI alterada (z ≥ 5)` : '—',
    rule: 'algún enlace alterado',
    answer: est?.pos ? 'sí' : 'no',
    real: 'sí',
    v: est ? (est.pos ? 'ok' : 'bad') : 'wait',
  });
  rows.push({
    q: '¿Se mueve?',
    data: ev?.movingFrac != null ? `${Math.round(ev.movingFrac * 100)} % de esos enlaces con turbulencia por encima de su umbral` : '—',
    rule: '≥ 50 % → se mueve (quieto, la respiración solo llega al 10–30 %)',
    answer: est?.moving == null ? '—' : est.moving ? 'se mueve' : 'quieto',
    real: realMoving ? 'camina' : 'quieto',
    v: est?.moving == null ? 'wait' : est.moving === realMoving ? 'ok' : 'bad',
  });
  const where =
    est?.locate === 'sombra' && est.shadow
      ? {
          data: `${est.shadow.links} enlaces con el RSSI atenuado; la mejor zona explica ${dec(est.shadow.score, 1)} dB`,
          rule: 'quieto: zona que mejor explica la sombra (si ≥ 0,8 dB)',
        }
      : est?.locate === 'mantenida'
        ? {
            data: est.shadow ? `sombra débil (${dec(est.shadow.score, 1)} dB < 0,8)` : 'quieto hace menos de 3 s',
            rule: 'sin sombra clara: la última posición medida en movimiento',
          }
        : { data: 'tomografía de los enlaces con la CSI alterada', rule: 'en movimiento: filtro de Bayes; la posición es el centro de la nube' };
  rows.push({
    q: '¿Dónde?',
    data: est?.pos ? `${where.data}. Nube de ±${dec(est.spread ?? 0)} m` : '—',
    rule: where.rule,
    answer: est?.pos ? `(${dec(est.pos.x, 1)}; ${dec(est.pos.y, 1)}) m` : '—',
    real: (
      <>
        ({dec(body.x, 1)}; {dec(body.y, 1)}) m{posErr != null && <span className="block text-ink-faint">error {dec(posErr)} m</span>}
      </>
    ),
    // ✓ cerca; ≈ dentro de la incertidumbre que declaran los datos (el anillo); ✗ fuera de ella.
    v: posErr == null ? 'wait' : posErr < 0.5 ? 'ok' : posErr <= Math.max(0.5, est?.spread ?? 0) * 1.2 ? 'near' : 'bad',
  });
  const hErr = est?.height != null ? Math.abs(est.height - SPECIES[species].height) : null;
  rows.push({
    q: '¿Qué altura?',
    data: est?.ratio != null ? `r = ${dec(est.ratio)}: enlaces altos alterados ÷ bajos (mediana de 15 s caminando)` : 'hace falta verlo caminar 3 s',
    rule: 'r ≥ 0,65 → adulto (altura por r); si no, «pequeño»: solo se sabe que mide 0,6–1,2 m',
    answer:
      est?.height != null && est.species
        ? `${est.species === 'adulto' ? 'adulto' : 'pequeño'} · ${heightLabel(est.species === 'adulto' ? est : { ...est, species: 'pequeño' })}`
        : '—',
    real: `${small ? 'pequeño' : 'adulto'} · ${dec(SPECIES[species].height)} m`,
    v:
      est?.species == null
        ? 'wait'
        : (est.species === 'adulto') === !small
          ? est.species !== 'adulto' || (hErr != null && hErr < 0.25)
            ? 'ok'
            : 'near'
          : 'bad',
  });
  if (small || est?.species === 'niño' || est?.species === 'perro')
    rows.push({
      q: '¿Niño o perro?',
      data:
        est?.breathHz != null
          ? `pico de respiración a ${perMin(est.breathHz)}/min, ${dec(ev?.breathProminence ?? 0, 1)} veces la media`
          : est?.moving === false
            ? `midiendo la respiración (${Math.min(12, Math.floor(est.stillSeconds))}/12 s quieto)`
            : 'caminando, el paso tapa la respiración',
      rule: '≥ 26/min → perro; menos → niño',
      answer: est?.species === 'niño' || est?.species === 'perro' ? est.species : est?.species === 'pequeño' ? 'sin decidir' : '—',
      real: `${species}${realMoving ? '' : `, respira ${perMin(SPECIES[species].breathHz)}/min`}`,
      v: est?.species === species ? 'ok' : est?.species === 'niño' || est?.species === 'perro' || est?.species === 'adulto' ? 'bad' : 'wait',
    });

  const r = est?.ratio ?? null;
  const X = (v: number) => `${Math.min(100, (v / 1.3) * 100)}%`;
  return (
    <div>
      <h3 className="label mb-1">Del dato a la respuesta</h3>
      <p className="mb-2 text-[12.5px] leading-snug text-ink-dim">
        Cada fila es una pregunta. «Dato» es el número que miden los ESP32 ahora mismo, «Regla» lo que se hace con él y «Real» lo que pasa en la cámara 1.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-[12px]">
          <thead>
            <tr className="border-b border-seam text-left text-ink-faint">
              <th className="py-1 pr-2 font-normal">Pregunta</th>
              <th className="py-1 pr-2 font-normal">Dato medido</th>
              <th className="py-1 pr-2 font-normal">Regla</th>
              <th className="py-1 pr-2 font-normal">Respuesta</th>
              <th className="py-1 pr-2 font-normal">Real</th>
              <th className="py-1 font-normal" aria-label="¿Coincide?" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.q} className="border-b border-seam/60 align-top">
                <td className="py-1.5 pr-2 font-semibold">{row.q}</td>
                <td className="py-1.5 pr-2 text-ink-dim">{row.data}</td>
                <td className="py-1.5 pr-2 text-ink-faint">{row.rule}</td>
                <td className="py-1.5 pr-2 font-mono">{row.answer}</td>
                <td className="py-1.5 pr-2 font-mono">{row.real}</td>
                <td className={`py-1.5 text-center text-[14px] font-bold ${VERDICT[row.v][1]}`}>{VERDICT[row.v][0]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-[11.5px] text-ink-faint">
        ✓ coincide · ≈ dentro del anillo de incertidumbre (o la clase bien con la altura lejos) · ✗ no coincide · … aún midiendo
      </p>
      <div className="mt-2">
        <p className="mb-0.5 text-[11.5px] text-ink-dim">El cociente r en su escala (calibrada con recorridos simulados):</p>
        <div className="relative h-6 rounded border border-seam bg-raised-2">
          <div className="absolute inset-y-0 left-0 bg-[#f6e8c9]" style={{ width: X(0.65) }} />
          <div className="absolute inset-y-0 right-0 bg-probe-soft" style={{ left: X(0.65) }} />
          <span className="absolute left-1 top-0.5 text-[11px] text-ink-dim">pequeño (niño o perro)</span>
          <span className="absolute top-0.5 text-[11px] text-ink-dim" style={{ left: `calc(${X(0.65)} + 4px)` }}>
            adulto
          </span>
          {r != null && <div className="absolute inset-y-0 w-[3px] bg-ink" style={{ left: X(r) }} title={`r = ${dec(r)}`} />}
        </div>
      </div>
    </div>
  );
}

/**
 * Los enlaces que pasan cerca del cuerpo real, ordenados por la altura a la que pasan: su z de CSI
 * (lo que usa la tomografía en movimiento) y la atenuación de su RSSI (lo que usa la sombra quieto).
 */
function LinkBars({ links, z, drops, body }: { links: ReturnType<typeof links3>; z: number[]; drops: Live['drops']; body: Body }) {
  const rows = links
    .map((l, i) => {
      const dx = l.rx.x - l.tx.x,
        dy = l.rx.y - l.tx.y;
      const u = Math.min(1, Math.max(0, ((body.x - l.tx.x) * dx + (body.y - l.tx.y) * dy) / (dx * dx + dy * dy || 1e-9)));
      const d = drops[i];
      return {
        id: l.id,
        h: l.tx.z + u * (l.rx.z - l.tx.z),
        d: Math.hypot(l.tx.x + u * dx - body.x, l.tx.y + u * dy - body.y),
        z: z[i] ?? 0,
        drop: d?.drop ?? 0,
        shadow: d ? shadowStrength(d.drop, d.sigma) > 0 : false,
      };
    })
    .filter((r) => r.d < 1.2)
    .sort((a, b) => b.h - a.h);
  return (
    <figure className="m-0">
      <figcaption className="mb-1 text-[13px]">
        <b>Los enlaces que pasan cerca del cuerpo</b>{' '}
        <span className="text-ink-dim">
          (a menos de 1,2 m en planta), de más alto a más bajo. Son los datos en bruto de los que salen las respuestas de la tabla.
        </span>
      </figcaption>
      <div className="mb-1 flex gap-2 text-[11px] text-ink-faint">
        <span className="w-14 shrink-0">enlace</span>
        <span className="w-12 shrink-0 text-right">pasa a</span>
        <span className="flex-1">CSI alterada: z (en movimiento)</span>
        <span className="w-24 shrink-0 text-right">RSSI (quieto)</span>
      </div>
      <div className="space-y-0.5">
        {rows.map((r) => (
          <div key={r.id} className="flex items-center gap-2 text-[11.5px]">
            <span className="w-14 shrink-0 font-mono text-ink-dim">{r.id}</span>
            <span className={`w-12 shrink-0 text-right font-mono ${r.h > 1.3 ? 'text-probe' : r.h < 0.8 ? 'text-amber' : 'text-ink-faint'}`}>{dec(r.h)} m</span>
            <div className="flex flex-1 items-center gap-1.5">
              <div className="h-2.5 flex-1 rounded-sm bg-raised">
                <div
                  className="h-full rounded-sm"
                  style={{ width: `${Math.min(100, (Math.log1p(Math.max(0, r.z)) / Math.log1p(300)) * 100)}%`, background: zColor(r.z) }}
                />
              </div>
              <span className="w-8 shrink-0 text-right font-mono">{r.z.toFixed(0)}</span>
            </div>
            <span className={`w-24 shrink-0 text-right font-mono ${r.shadow ? 'font-semibold text-[#6a3fb5]' : 'text-ink-faint'}`}>
              {r.drop >= 0 ? '−' : '+'}
              {dec(Math.abs(r.drop), 1)} dB
            </span>
          </div>
        ))}
        {!rows.length && <p className="text-[12px] text-ink-faint">Ningún enlace pasa cerca ahora mismo.</p>}
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
        Altura de paso: <span className="text-probe">alta (&gt; 1,3 m)</span>, <span className="text-amber">baja (&lt; 0,8 m)</span>. Un cuerpo bajo altera
        sobre todo los bajos. En morado, los enlaces cuyo RSSI baja más que 4 veces su ruido en vacío: los que dibujan la sombra.
      </p>
    </figure>
  );
}

function Experiment3() {
  const [rows, setRows] = useState<Result3[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run = () => {
    const jobs: [Species, Activity][] = SPECIES_LIST.flatMap((s) => [
      [s, 'camina'],
      [s, 'quieto'],
    ]);
    setBusy(true);
    setRows([]);
    let i = 0;
    const next = () => {
      if (i >= jobs.length) return setBusy(false);
      const [s, a] = jobs[i++];
      const r = a === 'camina' ? evaluate3(8, s) : evaluate3(8, s, Math.ceil(arrivalTime(s, 'centro', 50)) + 40, 11, 'quieto', 'centro');
      setRows((o) => [...(o ?? []), r]);
      window.setTimeout(next, 0);
    };
    window.setTimeout(next, 30);
  };
  const pct = (v: number) => `${Math.round(v * 100)} %`;
  const m = (v: number | null) => (v == null ? '—' : `${v.toFixed(2).replace('.', ',')} m`);
  return (
    <div className="border-t border-seam pt-3">
      <p className="mb-1 text-[13px]">
        <b>¿Cuánto se acierta?</b>{' '}
        <span className="text-ink-dim">
          Con 8 ESP32: cada cuerpo camina 30 s, o entra, da una vuelta y se queda quieto en el centro (se mide desde 18 s después de pararse).
        </span>
      </p>
      <button className="mb-2 rounded bg-probe px-3 py-1 text-[12.5px] font-semibold text-white disabled:opacity-50" onClick={run} disabled={busy}>
        {busy ? 'Midiendo…' : rows ? 'Repetir la medida' : 'Medir caminando y quieto'}
      </button>
      {rows && rows.length > 0 && (
        <table className="w-full text-[12px]">
          <thead>
            <tr className="text-left text-ink-faint">
              <th className="font-normal">Cuerpo</th>
              <th className="font-normal">Hace</th>
              <th className="text-right font-normal">¿Se mueve? acierto</th>
              <th className="text-right font-normal">Error de posición</th>
              <th className="text-right font-normal">Error de altura</th>
              <th className="text-right font-normal">Quién: acierto</th>
              <th className="text-right font-normal">Adulto o pequeño: acierto</th>
            </tr>
          </thead>
          <tbody className="font-mono">
            {rows.map((r) => (
              <tr key={`${r.species}${r.activity}`}>
                <td className="font-sans">{r.species}</td>
                <td className="font-sans">{r.activity}</td>
                <td className="text-right">{pct(r.motionCorrect)}</td>
                <td className="text-right">{m(r.posError)}</td>
                <td className="text-right">{m(r.heightError)}</td>
                <td className="text-right">{pct(r.correct)}</td>
                <td className="text-right">{pct(r.adultVsSmall)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="mt-2 text-[12px] leading-snug text-ink-dim">
        Cómo leerla: los aciertos son el % de estimaciones (2 por segundo) que coinciden con la cámara 1; los errores, la distancia media entre lo estimado y lo
        real. Caminando, a un niño o un perro la respuesta correcta es «pequeño», así que «Quién» sale bajo y «Adulto o pequeño» alto: no es un fallo, es lo que
        se puede saber. Quieto, la posición sale de la sombra del RSSI (error medio ≈ 0,7 m en los 3 sitios) y la clase, de la respiración.
      </p>
    </div>
  );
}
