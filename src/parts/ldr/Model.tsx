import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { PITCH } from '../../core/geometry';

const leg = new THREE.MeshStandardMaterial({ color: '#c9ccd1', metalness: 0.9, roughness: 0.3 });
const body = new THREE.MeshPhysicalMaterial({ color: '#f1e9d0', roughness: 0.2, clearcoat: 1, transparent: true, opacity: 0.92 });

/** Cápsula de 5 mm con la pista de sulfuro de cadmio en zigzag. */
function LdrModelImpl() {
  const track = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#d9b44a';
    c.beginPath();
    c.arc(64, 64, 62, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#a0331f';
    c.lineWidth = 9;
    c.beginPath();
    for (let i = 0; i < 7; i++) {
      const y = 20 + i * 14;
      c.lineTo(i % 2 ? 108 : 20, y);
      c.lineTo(i % 2 ? 20 : 108, y);
    }
    c.stroke();
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
  const cx = PITCH;
  return (
    <group>
      {[0, 2 * PITCH].map((x) => (
        <mesh key={x} position={[x, 1.5, 0]} material={leg} castShadow>
          <boxGeometry args={[0.5, 7, 0.5]} />
        </mesh>
      ))}
      <mesh position={[cx, 5.2, 0]} material={body} castShadow>
        <cylinderGeometry args={[2.6, 2.6, 2, 32]} />
      </mesh>
      <mesh position={[cx, 6.25, 0]} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[2.3, 32]} />
        <meshStandardMaterial map={track} roughness={0.4} />
      </mesh>
    </group>
  );
}

export const LdrModel = memo(LdrModelImpl);
