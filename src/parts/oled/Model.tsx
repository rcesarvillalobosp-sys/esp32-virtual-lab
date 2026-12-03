import { invalidate } from '@react-three/fiber';
import { memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { DisplayFrame } from '../../firmware/peripherals';
import { useLab } from '../../store/labStore';
import { ModuleBoard, PITCH } from '../moduleKit';
import type { PartModelProps } from '../types';
import { OLED_ACTIVE, OLED_D, OLED_W } from './definition';

const glass = new THREE.MeshStandardMaterial({ color: '#07090c', roughness: 0.15, metalness: 0.2 });
const flex = new THREE.MeshStandardMaterial({ color: '#b8742a', roughness: 0.5 });

/**
 * Pinta la GDDRAM en un lienzo de 128 × 64 tal como la mostraría el panel: páginas de 8 filas,
 * espejos (A0/A1, C0/C8; los módulos de 0,96" montan el panel girado, así que la imagen sale
 * derecha con A1 + C8, que es lo que envían los controladores habituales), inversión (A6/A7), contraste y sin luz si la pantalla está apagada o
 * la bomba de carga no se activó.
 */
export function paintFrame(ctx: CanvasRenderingContext2D, f: DisplayFrame | undefined) {
  const W = 128;
  const H = 64;
  const img = ctx.createImageData(W, H);
  const lit = Boolean(f && f.on && f.chargePump);
  const level = f ? 0.45 + 0.55 * (f.contrast / 255) : 0;
  const on = [Math.round(220 * level), Math.round(240 * level), Math.round(255 * level)];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let px = false;
      if (lit && f) {
        const sx = f.flipX ? x : W - 1 - x;
        const sy = f.flipY ? y : H - 1 - y;
        px = ((f.ram[(sy >> 3) * W + sx] >> (sy & 7)) & 1) === 1;
        if (f.inverse) px = !px;
      }
      const o = (y * W + x) * 4;
      img.data[o] = px ? on[0] : 6;
      img.data[o + 1] = px ? on[1] : 8;
      img.data[o + 2] = px ? on[2] : 12;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function OledModelImpl({ instance, sim }: PartModelProps) {
  const stored = useLab((s) => s.displays[instance.id]);
  // Sin alimentación el panel se apaga (y la GDDRAM se pierde: ver runtime).
  const frame = sim?.values.powered ? stored : undefined;
  const { canvas, tex } = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    return { canvas, tex };
  }, []);
  useEffect(() => {
    paintFrame(canvas.getContext('2d')!, frame);
    tex.needsUpdate = true;
    invalidate();
  }, [frame, canvas, tex]);
  useEffect(() => () => tex.dispose(), [tex]);
  const cx = 1.5 * PITCH;
  return (
    <ModuleBoard pins={4} labels={['GND', 'VCC', 'SCL', 'SDA']} width={OLED_W} depth={OLED_D} offsetX={cx} color="#1b4f93">
      <mesh position={[cx, 0.7, -OLED_D / 2 + 0.2]} material={glass} castShadow>
        <boxGeometry args={[OLED_W - 1, 1.4, 19]} />
      </mesh>
      <mesh position={[cx, 1.42, -OLED_D / 2 + 1]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[OLED_ACTIVE.w, OLED_ACTIVE.h]} />
        <meshBasicMaterial map={tex} toneMapped={false} />
      </mesh>
      <mesh position={[cx, 0.15, -OLED_D + 3.5]} material={flex}>
        <boxGeometry args={[12, 0.3, 3]} />
      </mesh>
    </ModuleBoard>
  );
}

export const OledModel = memo(OledModelImpl);
