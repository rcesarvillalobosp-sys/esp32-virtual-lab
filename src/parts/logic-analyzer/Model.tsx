import { RoundedBox } from '@react-three/drei';
import { memo } from 'react';
import * as THREE from 'three';
import { useCanvasTexture } from '../../scene/useCanvasTexture';
import type { PartModelProps } from '../types';
import { LA_CHANNELS, LA_COLORS, LA_DIM, LA_POST_PITCH } from './definition';

const FONT = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';
const caseMat = new THREE.MeshStandardMaterial({ color: '#23272b', roughness: 0.45, metalness: 0.4 });
const metalMat = new THREE.MeshStandardMaterial({ color: '#d4d7da', metalness: 0.95, roughness: 0.25 });

/** Caja de aluminio anodizado con la serigrafía de los canales y sus bornes de colores. */
function LogicAnalyzerImpl(_props: PartModelProps) {
  const top = useCanvasTexture(
    LA_DIM.w * 8,
    LA_DIM.d * 8,
    (ctx, w, h) => {
      ctx.fillStyle = '#23272b';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#c9d1d6';
      ctx.font = `700 ${4.2 * 8}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('LOGIC 8', w / 2, h * 0.35);
      ctx.font = `600 ${2.6 * 8}px ${FONT}`;
      ctx.fillStyle = '#8b979d';
      ctx.fillText('8 ch · 1 MΩ · 1,4 V', w / 2, h * 0.52);
      for (let k = 0; k <= LA_CHANNELS; k++) {
        const x = w / 2 + (k - 4) * LA_POST_PITCH * 8;
        ctx.fillStyle = k < LA_CHANNELS ? LA_COLORS[k] === '#1b1d1f' ? '#9aa4aa' : LA_COLORS[k] : '#9aa4aa';
        ctx.fillText(k < LA_CHANNELS ? `D${k}` : 'GND', x, h * 0.92);
      }
    },
    [],
  );
  return (
    <group>
      <RoundedBox args={[LA_DIM.w, LA_DIM.h, LA_DIM.d]} radius={3} smoothness={3} position={[0, LA_DIM.h / 2, 0]} material={caseMat} castShadow receiveShadow />
      <mesh position={[0, LA_DIM.h + 0.02, 0]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[LA_DIM.w - 4, LA_DIM.d - 4]} />
        <meshStandardMaterial map={top} roughness={0.5} />
      </mesh>
      {Array.from({ length: LA_CHANNELS + 1 }, (_, k) => (
        <group key={k} position={[(k - 4) * LA_POST_PITCH, 10, LA_DIM.d / 2]}>
          <mesh rotation-x={Math.PI / 2} position-z={3} castShadow>
            <cylinderGeometry args={[2.4, 2.6, 6, 18]} />
            <meshStandardMaterial color={k < LA_CHANNELS ? LA_COLORS[k] : '#111'} roughness={0.45} />
          </mesh>
          <mesh rotation-x={Math.PI / 2} position-z={6.6} material={metalMat}>
            <cylinderGeometry args={[1, 1, 1.6, 12]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export const LogicAnalyzerModel = memo(LogicAnalyzerImpl);
