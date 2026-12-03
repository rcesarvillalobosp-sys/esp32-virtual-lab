import { Html, Line } from '@react-three/drei';
import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { turnToRadians } from '../core/geometry';
import { netOfTerminal, probeMount } from '../core/netlist';
import { getDefinition, resolveParams } from '../core/registry';
import type { Footprint, Instance, TerminalRef } from '../core/types';
import { terminalKey } from '../core/types';
import { PART_MODELS } from '../parts/models';
import { volts } from '../sim/format';
import { useLab, useNetlist, useSolution } from '../store/labStore';
import { baseYOf, terminalPoint } from './geometry3d';

export const CYAN = '#0fb2c8';
export const GREEN = '#14b862';
export const AMBER = '#e09a12';

/* ───────────────────────── Continuidad: resalta el nodo completo ───────────────────────── */

const ringGeo = new THREE.RingGeometry(0.78, 1.32, 24).rotateX(-Math.PI / 2);
const ringMat = new THREE.MeshBasicMaterial({ color: GREEN, toneMapped: false, transparent: true, opacity: 1, depthWrite: false });
const focusGeo = new THREE.RingGeometry(1.2, 1.95, 28).rotateX(-Math.PI / 2);
const focusMat = new THREE.MeshBasicMaterial({ color: CYAN, toneMapped: false, depthWrite: false });
const tmp = new THREE.Object3D();
const MAX_RINGS = 400;

export function NetHighlights() {
  const hover = useLab((s) => s.hover);
  const selection = useLab((s) => s.selection);
  const draft = useLab((s) => s.wireDraft);
  const nl = useNetlist();
  const ref = useRef<THREE.InstancedMesh>(null);

  const focus: TerminalRef | null = hover ?? (selection?.kind === 'pin' ? selection.ref : null) ?? draft?.from ?? null;
  const net =
    selection?.kind === 'net' && !hover
      ? nl.netById.get(selection.id)
      : focus
        ? netOfTerminal(nl, focus)
        : undefined;

  const points = useMemo(() => {
    if (!net) return [];
    return net.terminals
      .map((t) => terminalPoint(nl, t))
      .filter((p): p is THREE.Vector3 => !!p)
      .slice(0, MAX_RINGS);
  }, [net, nl]);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    points.forEach((p, i) => {
      tmp.position.set(p.x, p.y + 0.06, p.z);
      tmp.updateMatrix();
      mesh.setMatrixAt(i, tmp.matrix);
    });
    mesh.count = points.length;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [points]);

  const focusPoint = focus ? terminalPoint(nl, focus) : null;

  return (
    <group renderOrder={10}>
      <instancedMesh ref={ref} args={[ringGeo, ringMat, MAX_RINGS]} raycast={() => null} frustumCulled={false} />
      {focusPoint && (
        <mesh geometry={focusGeo} material={focusMat} position={[focusPoint.x, focusPoint.y + 0.08, focusPoint.z]} raycast={() => null} />
      )}
    </group>
  );
}

/* ───────────────────────── Ficha flotante del pin bajo el cursor ───────────────────────── */

export function PinTooltip() {
  const hover = useLab((s) => s.hover);
  const dragging = useLab((s) => !!s.drag);
  const nl = useNetlist();
  const sim = useSolution();
  if (!hover || dragging) return null;
  const placed = nl.pins.get(terminalKey(hover));
  const point = terminalPoint(nl, hover);
  if (!placed || !point) return null;
  const net = netOfTerminal(nl, hover);
  const pin = placed.pin;
  const isSocket = pin.mount === 'socket';
  const members = net ? net.componentTerminals.filter((t) => t.instance !== hover.instance || t.pin !== hover.pin) : [];
  const voltage = net && sim.status === 'ok' ? sim.netVoltage.get(net.id) : undefined;
  const describe = (t: TerminalRef) => {
    const p = nl.pins.get(terminalKey(t));
    return p ? `${p.instance.label}.${p.pin.label}` : '';
  };

  return (
    <Html position={[point.x, point.y + 3, point.z]} style={{ pointerEvents: 'none' }} zIndexRange={[20, 0]}>
      <div className="pin-tip">
        <div className="pin-tip__head">
          <span className="pin-tip__label">{isSocket ? pin.label : `${placed.instance.label}.${pin.label}`}</span>
          {pin.name && pin.name !== pin.label && <span className="pin-tip__name">{pin.name}</span>}
          {voltage !== undefined && <span className="pin-tip__volt">{volts(voltage)}</span>}
        </div>
        {pin.functions && pin.functions.length > 0 && (
          <div className="pin-tip__funcs">{pin.functions.slice(0, 4).join('  ')}</div>
        )}
        {pin.role === 'gpio-input' && <div className="pin-tip__warn">Solo entrada</div>}
        {pin.strapping && <div className="pin-tip__warn">Pin de arranque</div>}
        <div className="pin-tip__net">
          {net && members.length > 0 ? (
            <>
              <span className="pin-tip__dot" /> {net.name}: {members.slice(0, 3).map(describe).join(', ')}
              {members.length > 3 && ` y ${members.length - 3} más`}
            </>
          ) : (
            <span className="pin-tip__free">Sin conexión</span>
          )}
        </div>
      </div>
    </Html>
  );
}

/* ───────────────────────── Esquinas de selección (estilo CAD) ───────────────────────── */

function Brackets({ fp, color, y = 0.25 }: { fp: Footprint; color: string; y?: number }) {
  const pad = 1.2;
  const x0 = fp.minX - pad;
  const x1 = fp.maxX + pad;
  const z0 = fp.minZ - pad;
  const z1 = fp.maxZ + pad;
  const len = Math.min(6, (x1 - x0) / 3, (z1 - z0) / 3);
  const segs: [number, number, number][][] = [];
  for (const [cx, sx] of [[x0, 1], [x1, -1]] as const)
    for (const [cz, sz] of [[z0, 1], [z1, -1]] as const)
      segs.push([
        [cx + sx * len, y, cz],
        [cx, y, cz],
        [cx, y, cz + sz * len],
      ]);
  return (
    <>
      {segs.map((pts, i) => (
        <Line key={i} points={pts} color={color} lineWidth={2.2} toneMapped={false} raycast={() => null} />
      ))}
    </>
  );
}

export function SelectionMarker() {
  const sel = useLab((s) => s.selection);
  const inst = useLab((s) => (s.selection?.kind === 'instance' ? s.doc.instances[s.selection.id] : undefined));
  const nl = useNetlist();
  if (sel?.kind !== 'instance' || !inst) return null;
  const def = getDefinition(inst.type);
  if (!def) return null;
  const fp = def.footprint(resolveParams(def, inst.params));
  return (
    <group position={[inst.position.x, baseYOf(nl, inst.id), inst.position.z]} rotation-y={turnToRadians(inst.rotation)}>
      <Brackets fp={fp} color={CYAN} />
      <Brackets fp={fp} color={CYAN} y={fp.height + 0.6} />
    </group>
  );
}

/* ───────────────────────── Pieza "en la mano" durante la colocación ───────────────────────── */

export function PlacementGhost() {
  const placement = useLab((s) => s.placement);
  const doc = useLab((s) => s.doc);
  const nl = useNetlist();
  if (!placement?.position) return null;
  const def = getDefinition(placement.type);
  const Model = PART_MODELS[placement.type];
  if (!def || !Model) return null;
  const params = resolveParams(def, placement.params);
  const candidate: Instance = {
    id: '__ghost',
    type: placement.type,
    label: '',
    position: placement.position,
    rotation: placement.rotation,
    params,
  };
  const mount = def.isMountSurface ? undefined : probeMount(doc, nl, candidate, def);
  const y = mount?.baseY ?? 0;
  return (
    <group position={[candidate.position.x, y, candidate.position.z]} rotation-y={turnToRadians(candidate.rotation)}>
      <group position-y={1.2}>
        <Model instance={candidate} params={params} />
      </group>
      <Brackets fp={def.footprint(params)} color={mount ? GREEN : CYAN} y={0.3} />
    </group>
  );
}
