import type { ThreeEvent } from '@react-three/fiber';
import { memo, useMemo } from 'react';
import * as THREE from 'three';
import type { Netlist } from '../core/netlist';
import type { TerminalRef, WireColor } from '../core/types';
import { terminalKey } from '../core/types';
import { useLab, useNetlist } from '../store/labStore';
import { terminalPoint } from './geometry3d';
import { markConsumed, wasConsumed } from './interaction';

export const WIRE_HEX: Record<WireColor, string> = {
  red: '#d4362c',
  black: '#26282b',
  orange: '#e8842c',
  yellow: '#e6c430',
  green: '#2f9d55',
  blue: '#2e6fd6',
  purple: '#8a52c9',
  white: '#e6e6e1',
};

export const WIRE_NAME_ES: Record<WireColor, string> = {
  red: 'rojo',
  black: 'negro',
  orange: 'naranja',
  yellow: 'amarillo',
  green: 'verde',
  blue: 'azul',
  purple: 'morado',
  white: 'blanco',
};

const WIRE_RADIUS = 0.6;
const plugMat = new THREE.MeshStandardMaterial({ color: '#1d1f22', roughness: 0.55 });
const pinMetal = new THREE.MeshStandardMaterial({ color: '#c9ccd1', metalness: 0.9, roughness: 0.3 });

/** socket: puente en un hueco · pin: Dupont hembra · post: clavija banana · probe: punta de prueba. */
type EndKind = 'socket' | 'pin' | 'post' | 'probe';

export interface WireEnd {
  point: THREE.Vector3;
  kind: EndKind;
  /** Para las puntas: dirección horizontal hacia la que se inclinan (hacia el instrumento). */
  lean?: THREE.Vector3;
}

const PROBE_LEN = 30;
const PROBE_TILT = 0.6; // rad (~34° respecto a la vertical)
const UP = new THREE.Vector3(0, 1, 0);

function probeAxis(end: WireEnd) {
  const d = end.lean ?? new THREE.Vector3(0, 0, 1);
  return new THREE.Vector3(d.x * Math.sin(PROBE_TILT), Math.cos(PROBE_TILT), d.z * Math.sin(PROBE_TILT)).normalize();
}

/** Punto por el que el cable sale del conector o de la punta. */
function exitPoint(end: WireEnd) {
  if (end.kind === 'probe') return end.point.clone().addScaledVector(probeAxis(end), PROBE_LEN);
  return end.point.clone().setY(end.point.y + exitHeight(end.kind));
}

export function endOf(nl: Netlist, ref: TerminalRef, asProbe = false): WireEnd | null {
  const point = terminalPoint(nl, ref);
  const p = nl.pins.get(terminalKey(ref));
  if (!point || !p) return null;
  if (asProbe && p.pin.mount !== 'post') return { point, kind: 'probe' };
  return { point, kind: p.pin.mount === 'socket' ? 'socket' : p.pin.mount === 'post' ? 'post' : 'pin' };
}

/** ¿Es un cable de medida (sale de un jack de instrumento)? Devuelve qué extremo lleva punta. */
export function probeEnds(nl: Netlist, a: TerminalRef, b: TerminalRef) {
  const ra = nl.pins.get(terminalKey(a))?.pin.role;
  const rb = nl.pins.get(terminalKey(b))?.pin.role;
  return { a: rb === 'meter' && ra !== 'meter', b: ra === 'meter' && rb !== 'meter' };
}

/** Altura sobre el terminal desde la que sale el cable (encima del conector). */
const EXIT: Record<EndKind, number> = { socket: 4.2, pin: 5.6, post: 14, probe: 30 };
const exitHeight = (k: EndKind) => EXIT[k];

/** Trayectoria: sale vertical del conector, forma un arco y entra vertical en el otro extremo. */
export function wireCurve(a: WireEnd, b: WireEnd | THREE.Vector3) {
  const bEnd: WireEnd = b instanceof THREE.Vector3 ? { point: b, kind: 'socket' } : b;
  const a1 = exitPoint(a);
  const b1 = exitPoint(bEnd);
  const d = Math.hypot(a1.x - b1.x, a1.z - b1.z);
  const lift = THREE.MathUtils.clamp(d * 0.22, 2.5, 42);
  const top = Math.max(a1.y, b1.y) + lift;
  const step = Math.min(lift, 6) * 0.5;
  const a2 = a1.clone().addScaledVector(a.kind === 'probe' ? probeAxis(a) : UP, step);
  const b2 = b1.clone().addScaledVector(bEnd.kind === 'probe' ? probeAxis(bEnd) : UP, step);
  const mid = a1.clone().lerp(b1, 0.5).setY(top);
  const pts = d < 0.01 ? [a1, a2] : [a1, a2, mid, b2, b1];
  return new THREE.CatmullRomCurve3(pts, false, 'centripetal');
}

function Plug({ end, color }: { end: WireEnd; color: string }) {
  const { point, kind } = end;
  if (kind === 'socket') {
    // Puente macho: punta metálica dentro del hueco y funda del color del cable.
    return (
      <group position={point}>
        <mesh position={[0, -0.8, 0]} material={pinMetal}>
          <cylinderGeometry args={[0.32, 0.32, 1.8, 10]} />
        </mesh>
        <mesh position={[0, 2.1, 0]} castShadow>
          <cylinderGeometry args={[0.85, 0.95, 4.2, 14]} />
          <meshStandardMaterial color={color} roughness={0.5} />
        </mesh>
      </group>
    );
  }
  if (kind === 'post') {
    // Clavija banana de 4 mm con funda del color del cable.
    return (
      <group position={point}>
        <mesh position={[0, 2.5, 0]} material={pinMetal}>
          <cylinderGeometry args={[1.9, 1.9, 5, 14]} />
        </mesh>
        <mesh position={[0, 9.5, 0]} castShadow>
          <cylinderGeometry args={[3.2, 3.6, 9, 18]} />
          <meshStandardMaterial color={color} roughness={0.45} />
        </mesh>
      </group>
    );
  }
  if (kind === 'probe') {
    // Punta de prueba inclinada hacia el instrumento: aguja, protector de dedos y mango.
    const q = new THREE.Quaternion().setFromUnitVectors(UP, probeAxis(end));
    return (
      <group position={point} quaternion={q}>
        <mesh position={[0, 3, 0]} material={pinMetal} castShadow>
          <cylinderGeometry args={[0.5, 0.1, 6, 12]} />
        </mesh>
        <mesh position={[0, 6.6, 0]} castShadow>
          <cylinderGeometry args={[3.1, 3.1, 1.3, 22]} />
          <meshStandardMaterial color={color} roughness={0.45} />
        </mesh>
        <mesh position={[0, 18.6, 0]} castShadow>
          <cylinderGeometry args={[2.2, 2.5, 22.8, 20]} />
          <meshStandardMaterial color={color} roughness={0.5} />
        </mesh>
      </group>
    );
  }
  // Conector Dupont hembra sobre un pin o una pata.
  return (
    <mesh position={[point.x, point.y + 2.0, point.z]} material={plugMat} castShadow>
      <boxGeometry args={[2.5, 7.2, 2.5]} />
    </mesh>
  );
}

/**
 * Puente plano de protoboard (como los de los kits de cables precortados): baja a los dos
 * huecos y cruza a ras de la placa. Se usa entre huecos de la misma protoboard y a corta distancia.
 */
const FLAT_MAX_SPAN = 70;
function flatJumperPath(a: THREE.Vector3, b: THREE.Vector3) {
  const h = 1.4;
  const r = 0.9;
  const dir = new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize();
  const top = (p: THREE.Vector3) => new THREE.Vector3(p.x, p.y + h, p.z);
  const path = new THREE.CurvePath<THREE.Vector3>();
  const aIn = new THREE.Vector3(a.x, a.y - 1.8, a.z);
  const bIn = new THREE.Vector3(b.x, b.y - 1.8, b.z);
  const aUp = top(a).setY(a.y + h - r);
  const bUp = top(b).setY(b.y + h - r);
  const aOut = top(a).addScaledVector(dir, r);
  const bOut = top(b).addScaledVector(dir, -r);
  path.add(new THREE.LineCurve3(aIn, aUp));
  path.add(new THREE.QuadraticBezierCurve3(aUp, top(a), aOut));
  path.add(new THREE.LineCurve3(aOut, bOut));
  path.add(new THREE.QuadraticBezierCurve3(bOut, top(b), bUp));
  path.add(new THREE.LineCurve3(bUp, bIn));
  return path;
}

function WireMeshImpl({ id }: { id: string }) {
  const wire = useLab((s) => s.doc.wires[id]);
  const selected = useLab((s) => s.selection?.kind === 'wire' && s.selection.id === id);
  const nl = useNetlist();
  const probe = wire ? probeEnds(nl, wire.a, wire.b) : { a: false, b: false };
  const a = wire ? endOf(nl, wire.a, probe.a) : null;
  const b = wire ? endOf(nl, wire.b, probe.b) : null;
  const meterLead = probe.a || probe.b;
  // Las puntas se inclinan hacia el otro extremo del cable (el instrumento).
  const leanTo = (from: WireEnd, to: WireEnd) => {
    const d = new THREE.Vector3(to.point.x - from.point.x, 0, to.point.z - from.point.z);
    from.lean = d.lengthSq() > 1e-6 ? d.normalize() : undefined;
  };
  if (a && b && a.kind === 'probe') leanTo(a, b);
  if (a && b && b.kind === 'probe') leanTo(b, a);
  const flat =
    !!wire &&
    !!a &&
    !!b &&
    a.kind === 'socket' &&
    b.kind === 'socket' &&
    wire.a.instance === wire.b.instance &&
    Math.abs(a.point.y - b.point.y) < 0.01 &&
    Math.hypot(a.point.x - b.point.x, a.point.z - b.point.z) <= FLAT_MAX_SPAN;
  const key = a && b ? `${a.point.toArray()}|${a.kind}|${b.point.toArray()}|${b.kind}|${flat}` : '';

  const geometry = useMemo(() => {
    if (!a || !b) return null;
    const curve = flat ? flatJumperPath(a.point, b.point) : wireCurve(a, b);
    const len = curve.getLength();
    const radius = flat ? 0.42 : meterLead ? 1.3 : WIRE_RADIUS;
    return new THREE.TubeGeometry(curve, Math.max(24, Math.min(160, Math.round(len * 1.4))), radius, 10, false);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!wire || !a || !b || !geometry) return null;
  const color = WIRE_HEX[wire.color];

  const onPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.nativeEvent.button !== 0 || wasConsumed()) return;
    const st = useLab.getState();
    if (st.placement) return;
    e.stopPropagation();
    markConsumed();
    if (st.tool === 'select') st.select({ kind: 'wire', id });
  };

  return (
    <group>
      <mesh geometry={geometry} castShadow onPointerDown={onPointerDown} onPointerMove={(e) => e.stopPropagation()}>
        <meshStandardMaterial
          color={color}
          roughness={0.42}
          emissive={selected ? '#3fd4e6' : '#000000'}
          emissiveIntensity={selected ? 0.55 : 0}
        />
      </mesh>
      {!flat && <Plug end={a} color={color} />}
      {!flat && <Plug end={b} color={color} />}
    </group>
  );
}

const WireMesh = memo(WireMeshImpl);

export function Wires() {
  const ids = useLab((s) => s.doc.wireOrder);
  return (
    <>
      {ids.map((id) => (
        <WireMesh key={id} id={id} />
      ))}
    </>
  );
}

/** Cable en construcción: del primer terminal al cursor (o al pin bajo el cursor). */
export function WireDraft() {
  const draft = useLab((s) => s.wireDraft);
  const hover = useLab((s) => s.hover);
  const cursor = useLab((s) => s.cursor);
  const color = useLab((s) => s.wireColor);
  const nl = useNetlist();

  const start = draft ? endOf(nl, draft.from) : null;
  const target = hover && draft ? endOf(nl, hover) : null;
  const endPoint = target?.point ?? (cursor ? new THREE.Vector3(cursor.x, cursor.y, cursor.z) : null);
  const key = start && endPoint ? `${start.point.toArray()}|${endPoint.toArray()}|${target?.kind}` : '';

  const geometry = useMemo(() => {
    if (!start || !endPoint) return null;
    const curve = wireCurve(start, target ?? endPoint);
    return new THREE.TubeGeometry(curve, 64, WIRE_RADIUS, 8, false);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!start || !geometry) return null;
  return (
    <group>
      <mesh geometry={geometry} raycast={() => null}>
        <meshStandardMaterial color={WIRE_HEX[color]} transparent opacity={0.6} roughness={0.4} depthWrite={false} />
      </mesh>
      <Plug end={start} color={WIRE_HEX[color]} />
    </group>
  );
}
