import type { ThreeEvent } from '@react-three/fiber';
import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { turnToRadians } from '../core/geometry';
import { getDefinition, getPins, resolveParams } from '../core/registry';
import type { ComponentDefinition, Instance, Params, PinDefinition } from '../core/types';
import { PART_MODELS } from '../parts/models';
import { getNetlist, useInstanceSim, useLab } from '../store/labStore';
import { beginPress, markConsumed, wasConsumed } from './interaction';

/** Pieza colocada en la mesa: modelo 3D + objetivos invisibles de sus pines. */
function PartNodeImpl({ id }: { id: string }) {
  const inst = useLab((s) => s.doc.instances[id]);
  const baseY = useLab((s) => getNetlist(s.doc).mounts.get(id)?.baseY ?? 0);
  const sim = useInstanceSim(id);
  const def = inst ? getDefinition(inst.type) : undefined;
  const params = useMemo(() => (def && inst ? resolveParams(def, inst.params) : {}), [def, inst]);
  if (!inst || !def) return null;
  const Model = PART_MODELS[inst.type];

  const onPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.nativeEvent.button !== 0 || e.object.userData.pinTarget || wasConsumed()) return;
    const st = useLab.getState();
    if (st.placement) return;
    e.stopPropagation();
    markConsumed();
    if (st.tool === 'wire') return;
    beginPress(id, null, e.nativeEvent.clientX, e.nativeEvent.clientY, e.point.y);
  };

  const onPointerMove = (e: ThreeEvent<PointerEvent>) => {
    // Bloquea lo que está detrás (p. ej. los huecos tapados por el ESP32).
    e.stopPropagation();
    if (!e.object.userData.pinTarget) useLab.getState().setHover(null);
  };

  return (
    <group
      position={[inst.position.x, baseY, inst.position.z]}
      rotation-y={turnToRadians(inst.rotation)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
    >
      {Model && <Model instance={inst} params={params} sim={sim} />}
      <PinTargets instance={inst} def={def} params={params} />
    </group>
  );
}

export const PartNode = memo(PartNodeImpl);

/* ───────────────────────────── Objetivos de pines ───────────────────────────── */

const targetGeo = new THREE.BoxGeometry(1, 1, 1);
const hiddenMat = new THREE.MeshBasicMaterial({ visible: false });
const tmp = new THREE.Object3D();

function targetBox(pin: PinDefinition): { size: [number, number, number]; y: number } {
  if (pin.mount === 'socket') return { size: [1.9, 0.7, 1.9], y: pin.attachY + 0.05 };
  if (pin.mount === 'post') return { size: [9, 9, 9], y: pin.attachY };
  if (pin.attachY > 3) return { size: [1.6, 2.4, 1.6], y: pin.attachY - 0.6 };
  return { size: [1.3, 2.4, 1.3], y: pin.attachY };
}

function PinTargetsImpl({ instance, def, params }: { instance: Instance; def: ComponentDefinition; params: Params }) {
  const pins = getPins(def, params).list;
  const ref = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    pins.forEach((pin, i) => {
      const { size, y } = targetBox(pin);
      tmp.position.set(pin.local.x, y, pin.local.z);
      tmp.scale.set(...size);
      tmp.updateMatrix();
      mesh.setMatrixAt(i, tmp.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.computeBoundingBox();
  }, [pins]);

  const refOf = (e: ThreeEvent<PointerEvent>) => {
    const pin = e.instanceId !== undefined ? pins[e.instanceId] : undefined;
    return pin ? { instance: instance.id, pin: pin.id } : null;
  };

  return (
    <instancedMesh
      ref={ref}
      args={[targetGeo, hiddenMat, pins.length]}
      userData={{ pinTarget: true }}
      onPointerMove={(e) => {
        e.stopPropagation();
        const st = useLab.getState();
        if (st.placement || st.drag) return;
        const r = refOf(e);
        if (r) st.setHover(r);
      }}
      onPointerOut={() => {
        const st = useLab.getState();
        if (st.hover?.instance === instance.id) st.setHover(null);
      }}
      onPointerDown={(e) => {
        if (e.nativeEvent.button !== 0 || wasConsumed()) return;
        const st = useLab.getState();
        if (st.placement) return;
        e.stopPropagation();
        markConsumed();
        const r = refOf(e);
        if (!r) return;
        if (st.tool === 'wire') st.clickTerminal(r);
        else beginPress(instance.id, r, e.nativeEvent.clientX, e.nativeEvent.clientY, e.point.y);
      }}
    />
  );
}

const PinTargets = memo(PinTargetsImpl);
