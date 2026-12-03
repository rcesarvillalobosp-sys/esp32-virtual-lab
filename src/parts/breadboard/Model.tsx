import { RoundedBox } from '@react-three/drei';
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { sceneRefs } from '../../scene/sceneRefs';
import { breadboardTexture } from '../../scene/textures';
import type { PartModelProps } from '../types';
import { BB_BOUNDS, BB_HEIGHT, BB_LENGTH, BB_WIDTH, rowZ } from './definition';

const CZ = (BB_BOUNDS.minZ + BB_BOUNDS.maxZ) / 2;
const bodyMat = new THREE.MeshStandardMaterial({ color: '#eae8e1', roughness: 0.62 });
const tabMat = new THREE.MeshStandardMaterial({ color: '#dcd9d0', roughness: 0.7 });

function BreadboardModelImpl({ instance }: PartModelProps) {
  const tex = useMemo(() => breadboardTexture(), []);
  const top = useRef<THREE.Mesh>(null);

  // La cara superior es una superficie de montaje: la usa el ratón para apoyar piezas encima.
  useEffect(() => {
    const m = top.current;
    if (!m) return;
    m.userData.instanceId = instance.id;
    sceneRefs.surfaces.add(m);
    return () => {
      sceneRefs.surfaces.delete(m);
    };
  }, [instance.id]);

  return (
    <group>
      <RoundedBox
        args={[BB_LENGTH, BB_HEIGHT, BB_WIDTH]}
        radius={1.1}
        smoothness={3}
        position={[0, BB_HEIGHT / 2, CZ]}
        material={bodyMat}
        castShadow
        receiveShadow
      />
      <mesh ref={top} position={[0, BB_HEIGHT + 0.02, CZ]} rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[BB_LENGTH - 0.6, BB_WIDTH - 0.6]} />
        <meshStandardMaterial map={tex} roughness={0.58} />
      </mesh>
      {/* Lengüetas de unión en los extremos de los rieles (como en las placas reales). */}
      {[rowZ(-3.5), rowZ(14.5)].map((z) =>
        [-1, 1].map((side) => (
          <mesh
            key={`${z}:${side}`}
            position={[side * (BB_LENGTH / 2 + 0.9), BB_HEIGHT / 2 - 0.6, z]}
            material={tabMat}
            castShadow
          >
            <boxGeometry args={[1.8, BB_HEIGHT - 2.4, 3.2]} />
          </mesh>
        )),
      )}
    </group>
  );
}

export const BreadboardModel = memo(BreadboardModelImpl);
