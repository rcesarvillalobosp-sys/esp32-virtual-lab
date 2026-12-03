import { memo, useEffect } from 'react';
import * as THREE from 'three';
import { PITCH } from '../../core/geometry';
import { useLab } from '../../store/labStore';
import type { PartModelProps } from '../types';
import { BUZZER_SPACING } from './definition';
import { buzzerSound } from './sound';

const shell = new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.55 });
const hole = new THREE.MeshStandardMaterial({ color: '#000', roughness: 1 });
const leg = new THREE.MeshStandardMaterial({ color: '#c9ccd1', metalness: 0.9, roughness: 0.3 });

function BuzzerModelImpl({ instance, sim }: PartModelProps) {
  const level = Number(sim?.values.level ?? 0);
  const muted = useLab((s) => s.muted);
  useEffect(() => {
    buzzerSound.set(instance.id, muted ? 0 : level);
  }, [instance.id, level, muted]);
  useEffect(() => () => buzzerSound.set(instance.id, 0), [instance.id]);
  const cx = BUZZER_SPACING / 2;
  return (
    <group>
      {[0, BUZZER_SPACING].map((x) => (
        <mesh key={x} position={[x, 1, 0]} material={leg}>
          <boxGeometry args={[0.45, 4, 0.45]} />
        </mesh>
      ))}
      <mesh position={[cx, 3 + 4.75, 0]} material={shell} castShadow>
        <cylinderGeometry args={[6, 6, 9.5, 40]} />
      </mesh>
      <mesh position={[cx, 3 + 9.52, 0]} material={hole}>
        <cylinderGeometry args={[1, 1, 0.05, 20]} />
      </mesh>
      <mesh position={[cx - PITCH * 1.2, 3 + 9.52, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[1.6, 1.6]} />
        <meshBasicMaterial color={level > 0 ? '#ffd34d' : '#555'} toneMapped={false} />
      </mesh>
    </group>
  );
}

export const BuzzerModel = memo(BuzzerModelImpl);
