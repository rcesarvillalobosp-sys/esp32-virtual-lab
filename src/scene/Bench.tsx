import { Environment, Lightformer, RoundedBox } from '@react-three/drei';
import { useMemo } from 'react';
import * as THREE from 'three';
import { MAT_SIZE, esdMatTexture } from './textures';

export const MAT_CENTER = { x: 0, z: 40 };

/**
 * Banco de trabajo: tablero fenólico oscuro, alfombrilla ESD impresa y su punto de tierra.
 * La cara superior de la alfombrilla está en y = 0.
 */
export function Bench() {
  const matTex = useMemo(() => esdMatTexture(), []);
  const matMaterials = useMemo(() => {
    const side = new THREE.MeshStandardMaterial({ color: '#3d5866', roughness: 0.9 });
    const top = new THREE.MeshStandardMaterial({ map: matTex, roughness: 0.86, metalness: 0 });
    return [side, side, top, side, side, side];
  }, [matTex]);

  const cord = useMemo(() => {
    const c = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-292, 3, -168),
      new THREE.Vector3(-300, 6, -186),
      new THREE.Vector3(-318, 2, -205),
      new THREE.Vector3(-345, -1, -240),
    ]);
    return new THREE.TubeGeometry(c, 40, 1.6, 10, false);
  }, []);

  return (
    <group>
      {/* Tablero del banco. */}
      <RoundedBox args={[1500, 40, 820]} radius={4} smoothness={3} position={[0, -22, 30]} receiveShadow>
        <meshStandardMaterial color="#b3bbb7" roughness={0.7} />
      </RoundedBox>
      {/* Alfombrilla ESD. */}
      <mesh position={[MAT_CENTER.x, -1, MAT_CENTER.z]} material={matMaterials} receiveShadow>
        <boxGeometry args={[MAT_SIZE.w, 2, MAT_SIZE.h]} />
      </mesh>
      {/* Broche de tierra con su cable. */}
      <mesh position={[-292, 1.2, -168]} castShadow>
        <cylinderGeometry args={[5, 5.5, 2.4, 28]} />
        <meshStandardMaterial color="#c3c8ce" metalness={0.92} roughness={0.25} />
      </mesh>
      <mesh geometry={cord} castShadow>
        <meshStandardMaterial color="#2b2e33" roughness={0.6} />
      </mesh>
    </group>
  );
}

/** Iluminación de banco: lámpara de trabajo cálida, relleno frío y reflejos de estudio. */
export function BenchLights() {
  return (
    <>
      <hemisphereLight args={['#eef4ff', '#8f9994', 0.75]} />
      <directionalLight
        position={[-260, 560, 320]}
        intensity={2.0}
        color="#fff3e2"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.25}
        shadow-camera-left={-340}
        shadow-camera-right={340}
        shadow-camera-top={300}
        shadow-camera-bottom={-300}
        shadow-camera-near={100}
        shadow-camera-far={1500}
      />
      <directionalLight position={[320, 220, -240]} intensity={0.55} color="#a9ccff" />
      <Environment resolution={256} frames={1}>
        <Lightformer form="rect" intensity={2.4} position={[0, 6, 0]} rotation-x={Math.PI / 2} scale={[10, 4, 1]} />
        <Lightformer form="rect" intensity={1.2} color="#bfe0ff" position={[-6, 2, 4]} rotation-y={Math.PI / 3} scale={[6, 2, 1]} />
        <Lightformer form="rect" intensity={0.8} color="#ffe6c9" position={[6, 2, -3]} rotation-y={-Math.PI / 2.5} scale={[5, 2, 1]} />
      </Environment>
    </>
  );
}
