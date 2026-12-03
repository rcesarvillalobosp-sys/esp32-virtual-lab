import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { PITCH } from '../../core/geometry';
import { useCanvasTexture } from '../../scene/useCanvasTexture';
import type { PartModelProps } from '../types';
import { DIODE_SPACING } from './definition';

const FONT = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';
const lead = new THREE.MeshStandardMaterial({ color: '#c9ccd1', metalness: 0.9, roughness: 0.3 });
const epoxy = new THREE.MeshStandardMaterial({ color: '#1b1c1e', roughness: 0.55 });
const band = new THREE.MeshStandardMaterial({ color: '#d7dadf', metalness: 0.4, roughness: 0.4 });
const tab = new THREE.MeshStandardMaterial({ color: '#c8ccd1', metalness: 0.9, roughness: 0.3 });

function useLabel(text: string, color = '#d7d9d6', w = 128, h = 128, size = 26) {
  return useCanvasTexture(
    w,
    h,
    (ctx) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = color;
      ctx.font = `700 ${size}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      text.split('\n').forEach((line, k, all) => ctx.fillText(line, w / 2, h / 2 + (k - (all.length - 1) / 2) * size * 1.1));
    },
    [text],
  );
}

/** Diodo axial DO-41 tumbado sobre la protoboard; la franja está en el lado del cátodo (+X). */
function DiodeImpl(_p: PartModelProps) {
  const cx = DIODE_SPACING / 2;
  const y = 2.2;
  return (
    <group>
      {[0, DIODE_SPACING].map((x) => (
        <mesh key={x} position={[x, y / 2 - 0.5, 0]} material={lead}>
          <boxGeometry args={[0.5, y + 1, 0.5]} />
        </mesh>
      ))}
      <mesh position={[cx, y, 0]} rotation-z={Math.PI / 2} material={lead}>
        <cylinderGeometry args={[0.3, 0.3, DIODE_SPACING, 8]} />
      </mesh>
      <mesh position={[cx, y, 0]} rotation-z={Math.PI / 2} material={epoxy} castShadow>
        <cylinderGeometry args={[1.35, 1.35, 5.2, 24]} />
      </mesh>
      <mesh position={[cx + 1.9, y, 0]} rotation-z={Math.PI / 2} material={band}>
        <cylinderGeometry args={[1.37, 1.37, 0.8, 24]} />
      </mesh>
    </group>
  );
}

/** TO-92 con la cara plana hacia +Z (transistores). */
function To92Impl({ instance }: PartModelProps) {
  const geo = useMemo(() => {
    const s = new THREE.Shape();
    s.moveTo(-2.4, 0);
    s.lineTo(2.4, 0);
    s.absarc(0, 0, 2.4, 0, Math.PI, true);
    const g = new THREE.ExtrudeGeometry(s, { depth: 5, bevelEnabled: false, curveSegments: 24 });
    g.rotateX(-Math.PI / 2);
    return g;
  }, []);
  const label = useLabel(instance.type === 'npn-2n2222' ? 'P2N\n2222A' : instance.type === 'pnp-2n2907' ? 'P2N\n2907A' : '');
  return (
    <group>
      {[0, PITCH, 2 * PITCH].map((x) => (
        <mesh key={x} position={[x, 1.2, 0]} material={lead} castShadow>
          <boxGeometry args={[0.45, 6.4, 0.4]} />
        </mesh>
      ))}
      <group position={[PITCH, 4.2, 0.3]}>
        <mesh geometry={geo} material={epoxy} castShadow />
        <mesh position={[0, 2.5, 0.02]}>
          <planeGeometry args={[4.6, 4.6]} />
          <meshStandardMaterial map={label} transparent />
        </mesh>
      </group>
    </group>
  );
}

/** TO-220 de pie, con la cara del texto hacia +Z y la pestaña metálica detrás. */
function To220Impl({ instance, params }: PartModelProps) {
  const text = instance.type === 'linear-regulator' ? String(params.model ?? 'L7805') : 'IRLZ44N';
  const label = useLabel(text, '#e3e5e2', 256, 128, text.length > 8 ? 28 : 34);
  return (
    <group>
      {[0, PITCH, 2 * PITCH].map((x) => (
        <mesh key={x} position={[x, 2.2, 0]} material={lead} castShadow>
          <boxGeometry args={[0.8, 8.4, 0.5]} />
        </mesh>
      ))}
      <group position={[PITCH, 6, -0.6]}>
        <mesh position={[0, 4.5, 0]} material={epoxy} castShadow>
          <boxGeometry args={[10, 9, 4.5]} />
        </mesh>
        <mesh position={[0, 8.6, -2.6]} material={tab} castShadow>
          <boxGeometry args={[10, 16.5, 1.3]} />
        </mesh>
        <mesh position={[0, 13.3, -1.9]} rotation-x={Math.PI / 2}>
          <cylinderGeometry args={[1.8, 1.8, 0.2, 20]} />
          <meshStandardMaterial color="#0e0f10" />
        </mesh>
        <mesh position={[0, 4.6, 2.27]}>
          <planeGeometry args={[9, 4.5]} />
          <meshStandardMaterial map={label} transparent />
        </mesh>
      </group>
    </group>
  );
}

export const DiodeModel = memo(DiodeImpl);
export const To92Model = memo(To92Impl);
export const To220Model = memo(To220Impl);
