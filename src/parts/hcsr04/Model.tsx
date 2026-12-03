import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { HEADER_H } from '../moduleHeader';
import { PITCH } from '../moduleKit';
import type { PartModelProps } from '../types';

const pcb = new THREE.MeshStandardMaterial({ color: '#1c5aa8', roughness: 0.55 });
const can = new THREE.MeshStandardMaterial({ color: '#c8ccd2', metalness: 0.85, roughness: 0.35 });
const mesh = new THREE.MeshStandardMaterial({ color: '#2a2c2f', roughness: 0.9 });
const plastic = new THREE.MeshStandardMaterial({ color: '#141516', roughness: 0.6 });
const gold = new THREE.MeshStandardMaterial({ color: '#d8c27a', metalness: 0.85, roughness: 0.3 });
const crystal = new THREE.MeshStandardMaterial({ color: '#d0d3d8', metalness: 0.9, roughness: 0.25 });

/**
 * HC-SR04: placa vertical (cara de los transductores hacia +Z), tira acodada en el borde inferior.
 * Los pines bajan a la protoboard en z = 0; la placa queda justo detrás.
 */
function SonarModelImpl(_props: PartModelProps) {
  const cx = 1.5 * PITCH;
  const label = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const x = c.getContext('2d')!;
    x.fillStyle = '#eef1f4';
    x.font = '700 30px "Barlow Semi Condensed", sans-serif';
    x.textAlign = 'center';
    x.fillText('Vcc  Trig  Echo  Gnd', 128, 44);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
  const boardY = HEADER_H + 10.5;
  return (
    <group>
      <mesh position={[cx, HEADER_H / 2, 0]} material={plastic} castShadow>
        <boxGeometry args={[4 * PITCH, HEADER_H, 2.5]} />
      </mesh>
      {[0, 1, 2, 3].map((k) => (
        <mesh key={k} position={[k * PITCH, HEADER_H / 2 - 2, 0]} material={gold}>
          <boxGeometry args={[0.64, HEADER_H + 7, 0.64]} />
        </mesh>
      ))}
      <mesh position={[cx, boardY, -2]} material={pcb} castShadow receiveShadow>
        <boxGeometry args={[45, 20, 1.6]} />
      </mesh>
      <mesh position={[cx, HEADER_H + 2.6, -1.15]}>
        <planeGeometry args={[16, 4]} />
        <meshBasicMaterial map={label} transparent toneMapped={false} />
      </mesh>
      {[-13, 13].map((dx) => (
        <group key={dx} position={[cx + dx, boardY + 1, -1.2]} rotation={[Math.PI / 2, 0, 0]}>
          <mesh material={can} castShadow position={[0, -6, 0]}>
            <cylinderGeometry args={[8, 8, 12, 40, 1, true]} />
          </mesh>
          <mesh material={mesh} position={[0, -11.6, 0]}>
            <cylinderGeometry args={[7.6, 7.6, 0.4, 40]} />
          </mesh>
        </group>
      ))}
      <mesh position={[cx, boardY + 7.2, -0.8]} material={crystal}>
        <boxGeometry args={[10, 3.6, 1]} />
      </mesh>
    </group>
  );
}

export const SonarModel = memo(SonarModelImpl);
