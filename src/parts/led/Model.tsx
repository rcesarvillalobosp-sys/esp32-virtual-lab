import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { PITCH } from '../../core/geometry';
import type { PartModelProps } from '../types';
import { LED_COLORS, LED_GEOMETRY as G } from './definition';

const leadMat = new THREE.MeshStandardMaterial({ color: '#c9ccd1', metalness: 0.9, roughness: 0.3 });
const frameMat = new THREE.MeshStandardMaterial({ color: '#9aa0a6', metalness: 0.85, roughness: 0.35 });
const INSERT_DEPTH = 2.2;

/** Cápsula: cilindro + cúpula, por revolución. */
function lensGeometry() {
  const pts: THREE.Vector2[] = [new THREE.Vector2(0, 0), new THREE.Vector2(G.lensRadius, 0)];
  const cyl = G.bodyHeight - G.lensRadius;
  pts.push(new THREE.Vector2(G.lensRadius, cyl));
  for (let i = 1; i <= 16; i++) {
    const a = (i / 16) * (Math.PI / 2);
    pts.push(new THREE.Vector2(Math.cos(a) * G.lensRadius, cyl + Math.sin(a) * G.lensRadius));
  }
  return new THREE.LatheGeometry(pts, 40);
}

/** Pestaña inferior con el lado plano del cátodo (hacia +X). */
function flangeGeometry() {
  const shape = new THREE.Shape();
  const r = G.flangeRadius;
  const flat = r * 0.82;
  const a = Math.acos(flat / r);
  shape.absarc(0, 0, r, a, Math.PI * 2 - a, false);
  shape.lineTo(flat, Math.sin(a) * r);
  const g = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: false, curveSegments: 40 });
  g.rotateX(-Math.PI / 2);
  return g;
}

const LENS_GEO = lensGeometry();
const FLANGE_GEO = flangeGeometry();

function LedModelImpl({ params, sim }: PartModelProps) {
  const c = LED_COLORS[String(params.color)] ?? LED_COLORS.red;
  // Brillo = corriente / 20 mA, calculado por el solucionador eléctrico.
  const brightness = Number(sim?.values.brightness ?? 0);
  const glow = brightness > 0 ? 0.25 + Math.sqrt(brightness) * 1.6 : 0;
  const flangeMat = useMemo(
    () => new THREE.MeshPhysicalMaterial({ color: c.lens, roughness: 0.35, transparent: true, opacity: 0.9 }),
    [c],
  );

  const cx = PITCH / 2;
  return (
    <group>
      {/* Patas: ánodo en x = 0, cátodo en x = 2,54 mm. */}
      {[0, PITCH].map((x) => (
        <mesh key={x} position={[x, (G.lift - INSERT_DEPTH) / 2 + 0.6, 0]} material={leadMat} castShadow>
          <boxGeometry args={[0.5, G.lift + INSERT_DEPTH + 1.2, 0.5]} />
        </mesh>
      ))}
      <group position={[cx, G.lift, 0]}>
        <mesh geometry={FLANGE_GEO} material={flangeMat} castShadow />
        <mesh geometry={LENS_GEO} position={[0, 1.0, 0]} castShadow>
          <meshPhysicalMaterial
            color={c.lens}
            roughness={0.32}
            transparent
            opacity={brightness > 0 ? 0.93 : 0.82}
            clearcoat={1}
            clearcoatRoughness={0.15}
            emissive={c.emit}
            emissiveIntensity={glow}
          />
        </mesh>
        {/* Marco interno: poste (ánodo) y yunque (cátodo) visibles a través del epoxi. */}
        <mesh position={[-0.55, 2.2, 0]} material={frameMat}>
          <boxGeometry args={[0.45, 2.6, 0.5]} />
        </mesh>
        <mesh position={[0.6, 2.0, 0]} material={frameMat}>
          <boxGeometry args={[0.9, 2.2, 0.5]} />
        </mesh>
        {/* Siempre montada: añadir o quitar luces obligaría a recompilar todos los shaders. */}
        <pointLight
          position={[0, 5, 0]}
          color={c.emit}
          intensity={brightness > 0.01 ? 260 * Math.min(1.4, brightness) : 0}
          distance={70}
          decay={2}
        />
      </group>
    </group>
  );
}

export const LedModel = memo(LedModelImpl);
