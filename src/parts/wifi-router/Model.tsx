import { RoundedBox } from '@react-three/drei';
import { memo } from 'react';
import * as THREE from 'three';
import { useCanvasTexture } from '../../scene/useCanvasTexture';
import { useLab } from '../../store/labStore';
import type { PartModelProps } from '../types';
import { ROUTER_DIM } from './definition';

const FONT = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';
const shell = new THREE.MeshStandardMaterial({ color: '#eef0ee', roughness: 0.35 });
const antenna = new THREE.MeshStandardMaterial({ color: '#1d1f21', roughness: 0.5 });

/** Router blanco con dos antenas y LED de alimentación, Wi-Fi y actividad. */
function RouterImpl({ instance, params }: PartModelProps) {
  const on = params.power !== 'off';
  const clients = useLab((s) => Object.values(s.net.stations).filter((st) => st.router === instance.id && st.connected).length);
  const activity = useLab((s) => s.net.activity[instance.id] ?? 0);
  const { w: W, h: H, d: D } = ROUTER_DIM;
  const label = useCanvasTexture(
    512,
    96,
    (ctx, cw, ch) => {
      ctx.clearRect(0, 0, cw, ch);
      ctx.fillStyle = '#5b666b';
      ctx.font = `700 40px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(params.ssid ?? 'LabESP32'), 10, ch / 2);
      ctx.font = `600 28px ${FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText('MQTT 192.168.4.1', cw - 10, ch / 2);
    },
    [params.ssid],
  );
  const leds: [string, number][] = [
    ['#4fe27f', on ? 1 : 0],
    ['#3ec3ef', on ? (clients ? 1 : 0.25) : 0],
    ['#ffb238', on ? Math.min(1, activity) : 0],
  ];
  return (
    <group>
      <RoundedBox args={[W, H, D]} radius={8} smoothness={4} position={[0, H / 2, 0]} material={shell} castShadow receiveShadow />
      <mesh position={[0, H + 0.05, 10]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[W - 20, (W - 20) * (96 / 512)]} />
        <meshBasicMaterial map={label} transparent toneMapped={false} />
      </mesh>
      {leds.map(([c, v], k) => (
        <mesh key={k} position={[-20 + k * 20, H * 0.55, D / 2 + 0.2]}>
          <boxGeometry args={[5, 2, 0.6]} />
          <meshStandardMaterial color="#26302a" emissive={c} emissiveIntensity={v * 2.4} toneMapped={false} />
        </mesh>
      ))}
      {[-1, 1].map((s) => (
        <group key={s} position={[s * (W / 2 - 14), H - 4, -D / 2 + 8]} rotation-z={s * -0.12}>
          <mesh position={[0, 45, 0]} material={antenna} castShadow>
            <cylinderGeometry args={[3, 4, 90, 16]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export const RouterModel = memo(RouterImpl);
