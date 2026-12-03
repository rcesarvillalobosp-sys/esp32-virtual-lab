import type { ThreeEvent } from '@react-three/fiber';
import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { markConsumed, wasConsumed } from '../../scene/interaction';
import { setControlsEnabled } from '../../scene/sceneRefs';
import { useLab } from '../../store/labStore';
import type { PartModelProps } from '../types';
import { POT_DIM, POT_SPACING } from './definition';

const bodyMat = new THREE.MeshStandardMaterial({ color: '#2456a6', roughness: 0.45 });
const knobMat = new THREE.MeshStandardMaterial({ color: '#e9ecef', roughness: 0.35 });
const legMat = new THREE.MeshStandardMaterial({ color: '#c9ccd1', metalness: 0.9, roughness: 0.3 });
const slotMat = new THREE.MeshStandardMaterial({ color: '#30363b', roughness: 0.6 });

/** Giro mostrado: de −135° (0 %) a +135° (100 %). */
const angleOf = (pos: number) => ((-135 + (270 * pos) / 100) * Math.PI) / 180;

/**
 * Arrastrar el eje horizontalmente lo gira (0,4 %/px). Un único paso de historial por gesto.
 */
function startKnobDrag(id: string, startPos: number, clientX: number) {
  const st = useLab.getState();
  st.updateParams(id, { position: startPos }); // entrada de historial para deshacer el gesto
  setControlsEnabled(false);
  document.body.dataset.dragging = 'true';
  const move = (e: PointerEvent) => {
    const pos = Math.round(Math.min(100, Math.max(0, startPos + (e.clientX - clientX) * 0.4)));
    const s = useLab.getState();
    const inst = s.doc.instances[id];
    if (!inst || inst.params.position === pos) return;
    useLab.setState({ doc: { ...s.doc, instances: { ...s.doc.instances, [id]: { ...inst, params: { ...inst.params, position: pos } } } } });
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    delete document.body.dataset.dragging;
    setControlsEnabled(true);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

function PotModelImpl({ instance, params }: PartModelProps) {
  const pos = Number(params.position ?? 50);
  const cx = POT_SPACING;
  const legs = useMemo(() => [0, POT_SPACING, 2 * POT_SPACING], []);
  const onKnob = (e: ThreeEvent<PointerEvent>) => {
    if (e.nativeEvent.button !== 0 || wasConsumed() || instance.id === '__ghost') return;
    const st = useLab.getState();
    if (st.placement || st.tool !== 'select') return;
    e.stopPropagation();
    markConsumed();
    st.select({ kind: 'instance', id: instance.id });
    startKnobDrag(instance.id, pos, e.nativeEvent.clientX);
  };
  return (
    <group>
      {legs.map((x) => (
        <mesh key={x} position={[x, 0.6, 0]} material={legMat} castShadow>
          <boxGeometry args={[0.6, 4.4, 0.5]} />
        </mesh>
      ))}
      <mesh position={[cx, 2.6 + POT_DIM.h / 2, -POT_DIM.d / 2 + 2.5]} material={bodyMat} castShadow receiveShadow>
        <boxGeometry args={[POT_DIM.w, POT_DIM.h, POT_DIM.d]} />
      </mesh>
      <group position={[cx, 2.6 + POT_DIM.h, -POT_DIM.d / 2 + 2.5]} rotation-y={-angleOf(pos)} onPointerDown={onKnob}>
        <mesh position-y={POT_DIM.knobH / 2} material={knobMat} castShadow>
          <cylinderGeometry args={[POT_DIM.knobR, POT_DIM.knobR, POT_DIM.knobH, 28]} />
        </mesh>
        <mesh position={[0, POT_DIM.knobH + 0.05, -POT_DIM.knobR / 2]} material={slotMat}>
          <boxGeometry args={[0.8, 0.2, POT_DIM.knobR]} />
        </mesh>
      </group>
    </group>
  );
}

export const PotModel = memo(PotModelImpl);
