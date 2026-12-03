import { useFrame } from '@react-three/fiber';
import { memo, useRef } from 'react';
import * as THREE from 'three';
import type { PartModelProps } from '../types';
import { MOTOR_DIM, MOTOR_POST_X } from './definition';

const can = new THREE.MeshStandardMaterial({ color: '#c3c7cc', metalness: 0.9, roughness: 0.3 });
const cap = new THREE.MeshStandardMaterial({ color: '#e3e0d6', roughness: 0.6 });
const shaft = new THREE.MeshStandardMaterial({ color: '#dfe2e5', metalness: 0.95, roughness: 0.2 });
const blade = new THREE.MeshStandardMaterial({ color: '#e2512e', roughness: 0.5 });
const terms = { p: new THREE.MeshStandardMaterial({ color: '#c8302a', roughness: 0.4 }), n: new THREE.MeshStandardMaterial({ color: '#1b1d1f', roughness: 0.4 }) };

/** La animación gira a 1/200 de la velocidad real (11 000 rpm no se pueden ver a 60 fps). */
export const VISUAL_SLOWDOWN = 200;

/**
 * Motor tipo 130 tumbado (eje hacia −X) con una hélice de dos palas. Gira con la ω que da el
 * solucionador. Con escena "bajo demanda", mientras gira pide fotogramas.
 */
function MotorImpl({ sim }: PartModelProps) {
  const omega = Number(sim?.values.omega ?? 0);
  const rotor = useRef<THREE.Group>(null);
  useFrame((state, delta) => {
    if (!rotor.current || Math.abs(omega) < 0.5) return;
    rotor.current.rotation.x += (omega / VISUAL_SLOWDOWN) * Math.min(delta, 0.05);
    state.invalidate();
  });
  const { can: D, len: L, shaft: S } = MOTOR_DIM;
  const y = D / 2 + 1;
  return (
    <group>
      {/* soporte */}
      <mesh position={[0, 0.8, 0]}>
        <boxGeometry args={[L * 0.8, 1.6, D * 0.8]} />
        <meshStandardMaterial color="#2b2f33" roughness={0.7} />
      </mesh>
      <group position={[0, y, 0]}>
        <mesh rotation-z={Math.PI / 2} material={can} castShadow>
          <cylinderGeometry args={[D / 2, D / 2, L, 36]} />
        </mesh>
        <mesh position={[L / 2 + 1, 0, 0]} rotation-z={Math.PI / 2} material={cap} castShadow>
          <cylinderGeometry args={[D / 2 - 1, D / 2 - 1, 2.4, 36]} />
        </mesh>
        {/* terminales hacia +Z en la tapa trasera */}
        {(['n', 'p'] as const).map((k, i) => (
          <mesh key={k} position={[MOTOR_POST_X[i], -y + 4, D / 2 + 3]} material={terms[k]}>
            <boxGeometry args={[2, 2.4, 6]} />
          </mesh>
        ))}
        <group ref={rotor} position={[-L / 2, 0, 0]}>
          <mesh position={[-S / 2, 0, 0]} rotation-z={Math.PI / 2} material={shaft}>
            <cylinderGeometry args={[1, 1, S, 12]} />
          </mesh>
          <mesh position={[-S, 0, 0]} rotation-z={Math.PI / 2} material={blade}>
            <cylinderGeometry args={[2.2, 2.2, 3, 16]} />
          </mesh>
          {[0, Math.PI].map((a) => (
            <mesh key={a} position={[-S, Math.cos(a) * 7, Math.sin(a) * 7]} rotation-x={a + 0.35} material={blade} castShadow>
              <boxGeometry args={[1.2, 12, 4.5]} />
            </mesh>
          ))}
        </group>
      </group>
    </group>
  );
}

export const MotorModel = memo(MotorImpl);
