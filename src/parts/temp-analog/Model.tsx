import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { PITCH } from '../../core/geometry';
import type { PartModelProps } from '../types';

const leg = new THREE.MeshStandardMaterial({ color: '#c9ccd1', metalness: 0.9, roughness: 0.3 });
const epoxy = new THREE.MeshStandardMaterial({ color: '#1b1c1e', roughness: 0.55 });

/** Cápsula TO-92: semicilindro con la cara plana hacia +Z y el nombre impreso. */
function TempModelImpl({ params }: PartModelProps) {
  const name = String(params.model ?? 'TMP36');
  const geo = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(-2.4, 0);
    shape.lineTo(2.4, 0);
    shape.absarc(0, 0, 2.4, 0, Math.PI, true);
    const g = new THREE.ExtrudeGeometry(shape, { depth: 5, bevelEnabled: false, curveSegments: 24 });
    g.rotateX(-Math.PI / 2);
    return g;
  }, []);
  const label = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const x = c.getContext('2d')!;
    x.fillStyle = '#d7d9d6';
    x.font = '700 30px "Barlow Semi Condensed", sans-serif';
    x.textAlign = 'center';
    x.fillText(name, 64, 70);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [name]);
  return (
    <group>
      {[0, PITCH, 2 * PITCH].map((x) => (
        <mesh key={x} position={[x, 1.2, 0]} material={leg} castShadow>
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

export const TempModel = memo(TempModelImpl);
