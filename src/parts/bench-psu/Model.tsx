import { RoundedBox } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { markConsumed, wasConsumed } from '../../scene/interaction';
import { drawSevenSeg } from '../../scene/sevenSeg';
import { useCanvasTexture } from '../../scene/useCanvasTexture';
import { useLab } from '../../store/labStore';
import type { PartModelProps } from '../types';
import { PSU_DIM, PSU_FRONT_Z, PSU_LIMITS, PSU_POST } from './definition';

const FONT = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';
const { w: W, h: H, d: D } = PSU_DIM;
const DISP = { w: 50, h: 24, y: 88, vx: -30, ix: 30 };
const KNOB = { y: 52, r: 11, vx: -30, ix: 30 };
const BTN = { x: -42, y: PSU_POST.y };

const caseMat = new THREE.MeshStandardMaterial({ color: '#4d5a63', roughness: 0.5, metalness: 0.35 });
const knobMat = new THREE.MeshStandardMaterial({ color: '#25292c', roughness: 0.5 });
const skirtMat = new THREE.MeshStandardMaterial({ color: '#c3c8c4', metalness: 0.8, roughness: 0.3 });
const metalMat = new THREE.MeshStandardMaterial({ color: '#d4d7da', metalness: 0.95, roughness: 0.25 });
const footMat = new THREE.MeshStandardMaterial({ color: '#1d2023', roughness: 0.8 });
const postMats = {
  pos: new THREE.MeshStandardMaterial({ color: '#c8302a', roughness: 0.4 }),
  neg: new THREE.MeshStandardMaterial({ color: '#1b1d1f', roughness: 0.4 }),
};

function usePanelTexture() {
  return useCanvasTexture(
    W * 8,
    H * 8,
    (ctx, cw, ch) => {
      const s = 8;
      const px = (x: number) => (x + W / 2) * s;
      const py = (y: number) => (H - y) * s;
      const g = ctx.createLinearGradient(0, 0, 0, ch);
      g.addColorStop(0, '#e9ebe6');
      g.addColorStop(1, '#dcdfd9');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = '#2b3236';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${3.6 * s}px ${FONT}`;
      ctx.fillText('Tensión', px(DISP.vx), py(DISP.y + DISP.h / 2 + 4.5));
      ctx.fillText('Corriente', px(DISP.ix), py(DISP.y + DISP.h / 2 + 4.5));
      ctx.font = `600 ${3 * s}px ${FONT}`;
      ctx.fillText('0–30 V', px(KNOB.vx), py(KNOB.y - KNOB.r - 5));
      ctx.fillText('0–3 A', px(KNOB.ix), py(KNOB.y - KNOB.r - 5));
      ctx.fillText('Salida', px(BTN.x), py(BTN.y + 10));
      ctx.fillText('CV', px(-6), py(66));
      ctx.fillText('CC', px(6), py(66));
      ctx.font = `700 ${4.2 * s}px ${FONT}`;
      ctx.fillStyle = '#c8302a';
      ctx.fillText('+', px(PSU_POST.posX), py(PSU_POST.y + 10));
      ctx.fillStyle = '#2b3236';
      ctx.fillText('−', px(PSU_POST.negX), py(PSU_POST.y + 10));
      // marcas de escala alrededor de los mandos
      ctx.strokeStyle = '#2b3236';
      ctx.lineWidth = 0.35 * s;
      for (const kx of [KNOB.vx, KNOB.ix]) {
        for (let t = 0; t <= 10; t++) {
          const a = (-135 + t * 27) * (Math.PI / 180);
          const r0 = KNOB.r + 2;
          const r1 = KNOB.r + (t % 5 === 0 ? 4.5 : 3.2);
          ctx.beginPath();
          ctx.moveTo(px(kx + Math.sin(a) * r0), py(KNOB.y + Math.cos(a) * r0));
          ctx.lineTo(px(kx + Math.sin(a) * r1), py(KNOB.y + Math.cos(a) * r1));
          ctx.stroke();
        }
      }
      // ventanas de los displays
      ctx.fillStyle = '#0d1012';
      for (const x of [DISP.vx, DISP.ix]) ctx.fillRect(px(x - DISP.w / 2), py(DISP.y + DISP.h / 2), DISP.w * s, DISP.h * s);
      ctx.font = `600 ${2.6 * s}px ${FONT}`;
      ctx.fillStyle = '#5b666b';
      ctx.textAlign = 'left';
      ctx.fillText('Fuente de laboratorio DC', px(-W / 2 + 6), py(H - 7));
    },
    [],
  );
}

function useDisplayTexture(text: string, color: string, dim: boolean) {
  return useCanvasTexture(
    400,
    192,
    (ctx, cw, ch) => {
      ctx.fillStyle = '#0b0e10';
      ctx.fillRect(0, 0, cw, ch);
      drawSevenSeg(ctx, text, cw - 18, 30, 132, 4, {
        on: dim ? `${color}66` : color,
        off: 'rgba(255,255,255,0.035)',
        skew: 0.1,
      });
    },
    [text, color, dim],
  );
}

const fmt = (v: number, decimals: number) => Math.max(0, v).toFixed(decimals);

function PsuModelImpl({ instance, params, sim }: PartModelProps) {
  const panel = usePanelTexture();
  const on = params.output === 'on';
  const vals = sim?.values;
  const vset = Number(params.voltage) || 0;
  const iset = Number(params.current) || 0;
  // Con la salida apagada, la pantalla muestra los valores ajustados (atenuados).
  const vText = on && vals ? fmt(Number(vals.v), Number(vals.v) >= 10 ? 2 : 3) : fmt(vset, vset >= 10 ? 2 : 3);
  const iText = on && vals ? fmt(Number(vals.i), 3) : fmt(iset, 3);
  const vDisp = useDisplayTexture(vText, '#ff5a36', !on);
  const iDisp = useDisplayTexture(iText, '#4fe27f', !on);
  const mode = String(vals?.mode ?? 'OFF');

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
    st.updateParams(instance.id, { output: on ? 'off' : 'on' });
  };

  const knobAngle = (v: number, max: number) => ((-135 + (270 * v) / max) * Math.PI) / 180;
  const Z = PSU_FRONT_Z;

  return (
    <group>
      <RoundedBox args={[W, H - 6, D]} radius={3} smoothness={3} position={[0, (H - 6) / 2 + 6, 0]} material={caseMat} castShadow receiveShadow />
      <mesh position={[0, H / 2, Z - 1]} material={frontMats} castShadow>
        <boxGeometry args={[W, H, 3]} />
      </mesh>
      {[-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}${sz}`} position={[sx * (W / 2 - 12), 3, sz * (D / 2 - 18)]} material={footMat}>
            <cylinderGeometry args={[7, 8, 6, 16]} />
          </mesh>
        )),
      )}
      {/* Displays */}
      {(
        [
          [DISP.vx, vDisp],
          [DISP.ix, iDisp],
        ] as const
      ).map(([x, tex]) => (
        <mesh key={x} position={[x, DISP.y, Z + 0.62]}>
          <planeGeometry args={[DISP.w - 2, DISP.h - 2]} />
          <meshBasicMaterial map={tex} toneMapped={false} />
        </mesh>
      ))}
      {/* LEDs CV / CC */}
      <mesh position={[-6, 61, Z + 0.8]} rotation-x={Math.PI / 2}>
        <cylinderGeometry args={[1.6, 1.6, 1.2, 16]} />
        <meshStandardMaterial color="#163a22" emissive="#4fe27f" emissiveIntensity={mode === 'CV' ? 2.2 : 0} toneMapped={false} />
      </mesh>
      <mesh position={[6, 61, Z + 0.8]} rotation-x={Math.PI / 2}>
        <cylinderGeometry args={[1.6, 1.6, 1.2, 16]} />
        <meshStandardMaterial color="#3a1616" emissive="#ff4b3a" emissiveIntensity={mode === 'CC' ? 2.2 : 0} toneMapped={false} />
      </mesh>
      {/* Mandos de tensión y corriente (posición según el ajuste) */}
      {(
        [
          [KNOB.vx, knobAngle(vset, PSU_LIMITS.vMax)],
          [KNOB.ix, knobAngle(iset, PSU_LIMITS.iMax)],
        ] as const
      ).map(([x, a]) => (
        <group key={x} position={[x, KNOB.y, Z + 0.5]} rotation-z={-a}>
          <mesh rotation-x={Math.PI / 2} position-z={1.5} material={skirtMat}>
            <cylinderGeometry args={[KNOB.r + 1.2, KNOB.r + 1.2, 3, 36]} />
          </mesh>
          <mesh rotation-x={Math.PI / 2} position-z={8} material={knobMat} castShadow>
            <cylinderGeometry args={[KNOB.r - 1, KNOB.r, 12, 36]} />
          </mesh>
          <mesh position={[0, KNOB.r - 4, 14.1]} material={skirtMat}>
            <boxGeometry args={[1.4, 6, 0.4]} />
          </mesh>
        </group>
      ))}
      {/* Botón de salida: clic para encender o apagar */}
      <group position={[BTN.x, BTN.y, Z]} onPointerDown={toggle}>
        <mesh position-z={3} material={knobMat} castShadow>
          <boxGeometry args={[16, 10, 6]} />
        </mesh>
        <mesh position-z={6.2}>
          <boxGeometry args={[12, 2, 0.6]} />
          <meshStandardMaterial color="#2c3a2f" emissive="#4fe27f" emissiveIntensity={on ? 1.6 : 0} toneMapped={false} />
        </mesh>
      </group>
      {/* Bornes de salida */}
      {(
        [
          ['pos', PSU_POST.posX],
          ['neg', PSU_POST.negX],
        ] as const
      ).map(([k, x]) => (
        <group key={k} position={[x, PSU_POST.y, Z]}>
          <mesh rotation-x={Math.PI / 2} position-z={4.5} material={postMats[k]} castShadow>
            <cylinderGeometry args={[5.5, 6, 9, 24]} />
          </mesh>
          <mesh rotation-x={Math.PI / 2} position-z={11} material={metalMat}>
            <cylinderGeometry args={[2.2, 2.2, 4, 16]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export const PsuModel = memo(PsuModelImpl);
