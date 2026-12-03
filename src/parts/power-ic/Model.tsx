import { memo } from 'react';
import * as THREE from 'three';
import { PITCH } from '../../core/geometry';
import { useCanvasTexture } from '../../scene/useCanvasTexture';
import type { PartModelProps } from '../types';

const FONT = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';
const body = new THREE.MeshStandardMaterial({ color: '#f1efe8', roughness: 0.55 });
const lead = new THREE.MeshStandardMaterial({ color: '#c9ccd1', metalness: 0.9, roughness: 0.3 });

/** DIP-4 blanco del PC817 sobre el canal central, con el punto del pin 1. */
function Pc817Impl(_p: PartModelProps) {
  const label = useCanvasTexture(
    192,
    128,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#2b2d30';
      ctx.font = `700 40px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('PC817', w / 2, h / 2);
      ctx.beginPath();
      ctx.arc(18, h - 18, 9, 0, Math.PI * 2);
      ctx.fill();
    },
    [],
  );
  const z = (-3 * PITCH) / 2;
  return (
    <group>
      {[
        [0, 0],
        [PITCH, 0],
        [0, -3 * PITCH],
        [PITCH, -3 * PITCH],
      ].map(([x, zz]) => (
        <mesh key={`${x},${zz}`} position={[x, 1.3, zz]} material={lead}>
          <boxGeometry args={[0.5, 3.4, 0.3]} />
        </mesh>
      ))}
      <mesh position={[PITCH / 2, 3.4, z]} material={body} castShadow>
        <boxGeometry args={[4.6, 3.4, 6.5]} />
      </mesh>
      <mesh position={[PITCH / 2, 5.12, z]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[4.4, 6.2]} />
        <meshStandardMaterial map={label} transparent />
      </mesh>
    </group>
  );
}

export const Pc817Model = memo(Pc817Impl);
