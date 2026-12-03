import { memo } from 'react';
import * as THREE from 'three';
import { PITCH } from '../../core/geometry';
import type { PartModelProps } from '../types';

const leadMat = new THREE.MeshStandardMaterial({ color: '#c9ccd1', metalness: 0.9, roughness: 0.3 });
const ferrite = new THREE.MeshStandardMaterial({ color: '#2b2c2e', roughness: 0.7 });
const copper = new THREE.MeshStandardMaterial({ color: '#c06a2c', metalness: 0.85, roughness: 0.3 });

/** Bobina de tambor: dos discos de ferrita y el devanado de cobre entre ellos. */
function InductorImpl(_props: PartModelProps) {
  return (
    <group>
      {[0, 2 * PITCH].map((x) => (
        <mesh key={x} position={[x, 0.6, 0]} material={leadMat}>
          <boxGeometry args={[0.5, 4.6, 0.5]} />
        </mesh>
      ))}
      <group position={[PITCH, 2.4, 0]}>
        <mesh position-y={0.6} material={ferrite} castShadow>
          <cylinderGeometry args={[4.2, 4.2, 1.2, 36]} />
        </mesh>
        <mesh position-y={4.2} material={copper} castShadow>
          <cylinderGeometry args={[3.4, 3.4, 6, 36]} />
        </mesh>
        <mesh position-y={7.8} material={ferrite} castShadow>
          <cylinderGeometry args={[4.2, 4.2, 1.2, 36]} />
        </mesh>
      </group>
    </group>
  );
}

export const InductorModel = memo(InductorImpl);
