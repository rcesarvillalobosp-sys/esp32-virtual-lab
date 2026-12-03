import { memo } from 'react';
import * as THREE from 'three';
import { IndicatorLed, ModuleBoard, PITCH } from '../moduleKit';
import type { PartModelProps } from '../types';

const chip = new THREE.MeshStandardMaterial({ color: '#1a1a1c', roughness: 0.4 });
const lens = new THREE.MeshPhysicalMaterial({ color: '#d9c98a', roughness: 0.15, transmission: 0.3, thickness: 0.5 });
const smd = new THREE.MeshStandardMaterial({ color: '#2b2b2b', roughness: 0.6 });

function Bh1750ModelImpl({ sim }: PartModelProps) {
  return (
    <ModuleBoard pins={5} labels={['VCC', 'GND', 'SCL', 'SDA', 'ADDR']} width={14} depth={19} offsetX={2 * PITCH} color="#2b3f9e" title="GY-302">
      <mesh position={[2 * PITCH, 0.5, -10]} material={chip} castShadow>
        <boxGeometry args={[3, 1, 1.6]} />
      </mesh>
      <mesh position={[2 * PITCH, 1.02, -10]} material={lens}>
        <boxGeometry args={[1.2, 0.05, 0.8]} />
      </mesh>
      {[-4, -2.2, 2.2, 4].map((x) => (
        <mesh key={x} position={[2 * PITCH + x, 0.3, -14.5]} material={smd}>
          <boxGeometry args={[1, 0.5, 1.8]} />
        </mesh>
      ))}
      <IndicatorLed position={[2 * PITCH - 4.5, 0.3, -5]} color="#ff3b2f" on={sim?.values.powered ? 1 : 0} />
    </ModuleBoard>
  );
}

export const Bh1750Model = memo(Bh1750ModelImpl);
