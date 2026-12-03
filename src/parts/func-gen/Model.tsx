import { RoundedBox } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { markConsumed, wasConsumed } from '../../scene/interaction';
import { useCanvasTexture } from '../../scene/useCanvasTexture';
import { si } from '../../sim/format';
import { useLab } from '../../store/labStore';
import type { PartModelProps } from '../types';
import { fgSettings } from './electrical';
import { FG_DIM, FG_FRONT_Z, FG_POST, waveValue, WAVEFORMS } from './definition';

const FONT = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';
const MONO = '"JetBrains Mono", "Consolas", monospace';
const { w: W, h: H, d: D } = FG_DIM;
const DISP = { x: -22, y: 46, w: 90, h: 34 };
const BTN = { x: 52, y: 46 };
const caseMat = new THREE.MeshStandardMaterial({ color: '#5a4b3c', roughness: 0.55, metalness: 0.25 });
const knobMat = new THREE.MeshStandardMaterial({ color: '#25292c', roughness: 0.5 });
const metalMat = new THREE.MeshStandardMaterial({ color: '#d4d7da', metalness: 0.95, roughness: 0.25 });
const footMat = new THREE.MeshStandardMaterial({ color: '#1d2023', roughness: 0.8 });
const postMats = {
  out: new THREE.MeshStandardMaterial({ color: '#e0b324', roughness: 0.4 }),
  com: new THREE.MeshStandardMaterial({ color: '#1b1d1f', roughness: 0.4 }),
};

function FuncGenImpl({ instance, params }: PartModelProps) {
  const s = fgSettings(params);
  const panel = useCanvasTexture(
    W * 6,
    H * 6,
    (ctx, cw, ch) => {
      const k = 6;
      const px = (x: number) => (x + W / 2) * k;
      const py = (y: number) => (H - y) * k;
      ctx.fillStyle = '#e6e2da';
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = '#2b3236';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `600 ${3 * k}px ${FONT}`;
      ctx.fillText('OUT 50 Ω', px(FG_POST.outX), py(FG_POST.y + 11));
      ctx.fillText('COM', px(FG_POST.comX), py(FG_POST.y + 11));
      ctx.fillText('Salida', px(BTN.x), py(BTN.y + 10));
      ctx.font = `600 ${2.6 * k}px ${FONT}`;
      ctx.fillStyle = '#5b666b';
      ctx.textAlign = 'left';
      ctx.fillText('Generador de funciones · 0,1 Hz – 100 kHz', px(-W / 2 + 6), py(H - 6));
    },
    [],
  );
  const display = useCanvasTexture(
    450,
    170,
    (ctx, cw, ch) => {
      ctx.fillStyle = '#0d1311';
      ctx.fillRect(0, 0, cw, ch);
      const col = s.on ? '#7cf0b0' : '#3c6a55';
      ctx.fillStyle = col;
      ctx.font = `500 52px ${MONO}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(si(s.freq, 'Hz', 4), cw - 16, 66);
      ctx.font = `500 30px ${MONO}`;
      ctx.fillText(`${si(s.vpp, 'Vpp', 3)}  off ${si(s.offset, 'V', 3)}`, cw - 16, 112);
      ctx.textAlign = 'left';
      ctx.fillText(WAVEFORMS.find((w) => w.value === s.wave)?.label ?? '', 16, 152);
      // icono de la forma de onda
      ctx.strokeStyle = col;
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let i = 0; i <= 120; i++) {
        const t = i / 60;
        const y = 136 - waveValue(s.wave, 1, 24, 0, t) * 0.9;
        if (i === 0) ctx.moveTo(300 + i, y);
        else ctx.lineTo(300 + i, y);
      }
      ctx.stroke();
      ctx.fillStyle = s.on ? '#ffcf4a' : '#555';
      ctx.fillText(s.on ? 'ON' : 'OFF', 16, 40);
    },
    [s.freq, s.vpp, s.offset, s.wave, s.on],
  );
  const frontMats = useMemo(() => {
    const front = new THREE.MeshStandardMaterial({ map: panel, roughness: 0.55 });
    return [caseMat, caseMat, caseMat, caseMat, front, caseMat];
  }, [panel]);
  const toggle = (e: ThreeEvent<PointerEvent>) => {
    if (e.nativeEvent.button !== 0 || wasConsumed() || instance.id === '__ghost') return;
    const st = useLab.getState();
    if (st.placement || st.tool !== 'select') return;
    e.stopPropagation();
    markConsumed();
    st.updateParams(instance.id, { output: s.on ? 'off' : 'on' });
  };
  const Z = FG_FRONT_Z;
  return (
    <group>
      <RoundedBox args={[W, H - 6, D]} radius={3} smoothness={3} position={[0, (H - 6) / 2 + 6, 0]} material={caseMat} castShadow receiveShadow />
      <mesh position={[0, H / 2, Z - 1]} material={frontMats} castShadow>
        <boxGeometry args={[W, H, 3]} />
      </mesh>
      {[-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}${sz}`} position={[sx * (W / 2 - 12), 3, sz * (D / 2 - 16)]} material={footMat}>
            <cylinderGeometry args={[6, 7, 6, 16]} />
          </mesh>
        )),
      )}
      <mesh position={[DISP.x, DISP.y, Z + 0.62]}>
        <planeGeometry args={[DISP.w, DISP.h]} />
        <meshBasicMaterial map={display} toneMapped={false} />
      </mesh>
      <group position={[BTN.x, BTN.y, Z]} onPointerDown={toggle}>
        <mesh position-z={3} material={knobMat} castShadow>
          <boxGeometry args={[16, 10, 6]} />
        </mesh>
        <mesh position-z={6.2}>
          <boxGeometry args={[12, 2, 0.6]} />
          <meshStandardMaterial color="#3a3320" emissive="#ffcf4a" emissiveIntensity={s.on ? 1.6 : 0} toneMapped={false} />
        </mesh>
      </group>
      {(
        [
          ['out', FG_POST.outX],
          ['com', FG_POST.comX],
        ] as const
      ).map(([k, x]) => (
        <group key={k} position={[x, FG_POST.y, Z]}>
          <mesh rotation-x={Math.PI / 2} position-z={4.5} material={postMats[k]} castShadow>
            <cylinderGeometry args={[5, 5.5, 9, 24]} />
          </mesh>
          <mesh rotation-x={Math.PI / 2} position-z={10.5} material={metalMat}>
            <cylinderGeometry args={[2, 2, 3.5, 16]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export const FuncGenModel = memo(FuncGenImpl);
