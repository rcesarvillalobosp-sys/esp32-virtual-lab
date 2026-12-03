import { memo } from 'react';
import * as THREE from 'three';
import { IndicatorLed, ModuleBoard, PITCH } from '../moduleKit';
import type { PartModelProps } from '../types';
import { L298_DIM, L298_POSTS } from './definition';

const sink = new THREE.MeshStandardMaterial({ color: '#1a1b1d', metalness: 0.6, roughness: 0.45 });
const terminal = new THREE.MeshStandardMaterial({ color: '#2a63c4', roughness: 0.5 });
const screw = new THREE.MeshStandardMaterial({ color: '#c9ccd1', metalness: 0.9, roughness: 0.3 });
const jumper = new THREE.MeshStandardMaterial({ color: '#151515', roughness: 0.6 });

/** Placa roja con el disipador de aletas, borneras azules y los puentes de ENA/ENB/regulador. */
function L298Impl({ params, sim }: PartModelProps) {
  const cx = 2.5 * PITCH;
  const posts = Object.values(L298_POSTS);
  return (
    <ModuleBoard pins={6} labels={['ENA', 'IN1', 'IN2', 'IN3', 'IN4', 'ENB']} width={L298_DIM.w} depth={L298_DIM.d} offsetX={cx} color="#b3262a" title="L298N">
      {/* disipador con aletas */}
      <group position={[cx, 0, -20]}>
        <mesh position={[0, 1.5, 0]} material={sink}>
          <boxGeometry args={[23, 3, 16]} />
        </mesh>
        {Array.from({ length: 8 }, (_, k) => (
          <mesh key={k} position={[-9.6 + k * 2.75, 12, 0]} material={sink} castShadow>
            <boxGeometry args={[1.1, 21, 16]} />
          </mesh>
        ))}
      </group>
      {/* borneras: un bloque por terminal */}
      {posts.map(([x, z]) => (
        <group key={`${x},${z}`} position={[x, 0, z]}>
          <mesh position={[0, 4, 0]} material={terminal} castShadow>
            <boxGeometry args={[6.5, 8, 7]} />
          </mesh>
          <mesh position={[0, 8.05, 0]} material={screw}>
            <cylinderGeometry args={[1.6, 1.6, 0.3, 16]} />
          </mesh>
        </group>
      ))}
      {/* puentes (jumpers) puestos */}
      {params.jumperA === 'on' && (
        <mesh position={[0, 3, -1.2]} material={jumper}>
          <boxGeometry args={[2.6, 6, 5]} />
        </mesh>
      )}
      {params.jumperB === 'on' && (
        <mesh position={[5 * PITCH, 3, -1.2]} material={jumper}>
          <boxGeometry args={[2.6, 6, 5]} />
        </mesh>
      )}
      {params.reg !== 'off' && (
        <mesh position={[cx + 14, 3, -L298_DIM.d + 11]} material={jumper}>
          <boxGeometry args={[5, 6, 2.6]} />
        </mesh>
      )}
      <IndicatorLed position={[cx - 15, 0.3, -L298_DIM.d + 11]} color="#ff3b2f" on={sim?.values.logic ? 1 : 0} />
    </ModuleBoard>
  );
}

export const L298Model = memo(L298Impl);
