import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { PITCH } from '../../core/geometry';
import { esp32SilkscreenTexture, moduleCanLabelTexture, moduleTopTexture } from '../../scene/textures';
import type { PartModelProps } from '../types';
import { ESP32_DIM, ESP32_PIN_X, ESP32_ROW_FAR_Z, ESP32_ROW_NEAR_Z } from './definition';

/**
 * Modelo 3D del ESP32 DevKit V1 a escala real (mm). Origen en la rejilla; y = 0 es la base de
 * las tiras de pines, que es donde apoya sobre la protoboard.
 */

const H = ESP32_DIM.headerHeight;
const T = ESP32_DIM.pcbThickness;
const TOP = H + T;
const PCB_CX = (ESP32_DIM.pcbMinX + ESP32_DIM.pcbMaxX) / 2;
const PCB_CZ = (ESP32_DIM.pcbMinZ + ESP32_DIM.pcbMaxZ) / 2;
const PCB_L = ESP32_DIM.pcbMaxX - ESP32_DIM.pcbMinX;
const PCB_W = ESP32_DIM.pcbMaxZ - ESP32_DIM.pcbMinZ;

const MOD = { minX: ESP32_DIM.pcbMaxX - 25.5 - 0.1, maxX: ESP32_DIM.pcbMaxX - 0.1, z: PCB_CZ, w: 18 };

const mats = {
  plastic: new THREE.MeshStandardMaterial({ color: '#121314', roughness: 0.55 }),
  pin: new THREE.MeshStandardMaterial({ color: '#d8c27a', metalness: 0.85, roughness: 0.28 }),
  pcbEdge: new THREE.MeshStandardMaterial({ color: '#1a2230', roughness: 0.7 }),
  modulePcb: new THREE.MeshStandardMaterial({ color: '#1a2744', roughness: 0.6 }),
  can: new THREE.MeshStandardMaterial({ color: '#cfd3d8', metalness: 0.92, roughness: 0.3 }),
  usb: new THREE.MeshStandardMaterial({ color: '#b9bec4', metalness: 0.95, roughness: 0.22 }),
  ic: new THREE.MeshStandardMaterial({ color: '#17181a', roughness: 0.45 }),
  tab: new THREE.MeshStandardMaterial({ color: '#c3c7cc', metalness: 0.9, roughness: 0.3 }),
  cap: new THREE.MeshStandardMaterial({ color: '#b89a6a', roughness: 0.5 }),
  capEnd: new THREE.MeshStandardMaterial({ color: '#d5d8db', metalness: 0.8, roughness: 0.3 }),
  btnFrame: new THREE.MeshStandardMaterial({ color: '#aeb3b9', metalness: 0.9, roughness: 0.35 }),
  btnCap: new THREE.MeshStandardMaterial({ color: '#202124', roughness: 0.65 }),
};

const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const pinGeo = new THREE.BoxGeometry(0.64, H + T + 1.4 + 6, 0.64);

/** Pequeños componentes SMD (condensadores/resistencias 0603) en posiciones fijas. */
const SMD_0603: [number, number, number][] = [
  [-13.6, -6.2, 0], [-13.6, 4.6, 0], [-9.2, -9.6, 1], [-6.4, 7.6, 1], [-1.2, -3.2, 0],
  [-1.2, 2.2, 0], [-19.4, -4.0, 1], [-19.4, 2.0, 1], [0.8, -9.8, 1], [0.8, 7.8, 1],
];

function Box({ size, position, material }: { size: [number, number, number]; position: [number, number, number]; material: THREE.Material }) {
  return (
    <mesh geometry={boxGeo} material={material} scale={size} position={position} castShadow receiveShadow />
  );
}

function Esp32ModelImpl({ sim }: PartModelProps) {
  const pwr = Math.min(1, Number(sim?.values.pwrLed ?? 0));
  const io2 = Math.min(1, Number(sim?.values.io2Led ?? 0));
  const silk = useMemo(() => esp32SilkscreenTexture(), []);
  const modTop = useMemo(() => moduleTopTexture(), []);
  const canLabel = useMemo(() => moduleCanLabelTexture(), []);
  // Orden de caras de BoxGeometry: +X, −X, +Y (arriba), −Y, +Z, −Z.
  const pcbMaterials = useMemo(() => {
    const top = new THREE.MeshStandardMaterial({ map: silk, roughness: 0.42, metalness: 0.05 });
    const e = mats.pcbEdge;
    return [e, e, top, e, e, e];
  }, [silk]);
  const moduleMaterials = useMemo(() => {
    const top = new THREE.MeshStandardMaterial({ map: modTop, roughness: 0.5 });
    const e = mats.modulePcb;
    return [e, e, top, e, e, e];
  }, [modTop]);

  const pinPositions = useMemo(() => {
    const out: [number, number][] = [];
    for (let k = 0; k < 15; k++) {
      out.push([ESP32_PIN_X(k), ESP32_ROW_NEAR_Z], [ESP32_PIN_X(k), ESP32_ROW_FAR_Z]);
    }
    return out;
  }, []);

  const canTopY = TOP + 0.8 + 2.4;

  return (
    <group>
      {/* Tiras de pines macho (espaciador de plástico + pines dorados). */}
      {[ESP32_ROW_NEAR_Z, ESP32_ROW_FAR_Z].map((z) => (
        <Box key={z} size={[15 * PITCH, H, 2.5]} position={[0, H / 2, z]} material={mats.plastic} />
      ))}
      {pinPositions.map(([x, z]) => (
        <mesh
          key={`${x}:${z}`}
          geometry={pinGeo}
          material={mats.pin}
          position={[x, (H + T + 1.4 - 6) / 2, z]}
          castShadow
        />
      ))}

      {/* PCB con serigrafía. */}
      <mesh position={[PCB_CX, H + T / 2, PCB_CZ]} material={pcbMaterials} castShadow receiveShadow>
        <boxGeometry args={[PCB_L, T, PCB_W]} />
      </mesh>

      {/* Módulo ESP32-WROOM-32: PCB del módulo con antena + blindaje metálico. */}
      <mesh position={[(MOD.minX + MOD.maxX) / 2, TOP + 0.4, MOD.z]} material={moduleMaterials} castShadow receiveShadow>
        <boxGeometry args={[MOD.maxX - MOD.minX, 0.8, MOD.w]} />
      </mesh>
      <Box size={[17.4, 2.4, 16.2]} position={[MOD.minX + 0.7 + 8.7, TOP + 0.8 + 1.2, MOD.z]} material={mats.can} />
      <mesh position={[MOD.minX + 0.7 + 8.7, canTopY + 0.02, MOD.z]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[17.4, 16.2]} />
        <meshStandardMaterial map={canLabel} transparent metalness={0.6} roughness={0.4} depthWrite={false} />
      </mesh>

      {/* Conector micro-USB. */}
      <Box size={[5.8, 2.8, 7.6]} position={[ESP32_DIM.pcbMinX + 2.9 - 1.1, TOP + 1.4, PCB_CZ]} material={mats.usb} />
      <Box size={[0.3, 1.2, 5.6]} position={[ESP32_DIM.pcbMinX - 1.2, TOP + 1.4, PCB_CZ]} material={mats.ic} />

      {/* Pulsadores EN y BOOT. */}
      {[-8.4, 5.8].map((z) => (
        <group key={z} position={[-17.2, TOP, z]}>
          <Box size={[3.6, 1.3, 6]} position={[0, 0.65, 0]} material={mats.btnFrame} />
          <mesh position={[0, 1.55, 0]} material={mats.btnCap} castShadow>
            <cylinderGeometry args={[1.1, 1.1, 0.7, 20]} />
          </mesh>
        </group>
      ))}

      {/* Regulador AMS1117-3.3 (SOT-223). */}
      <Box size={[6.5, 1.6, 3.5]} position={[-7.6, TOP + 0.8, -8.0]} material={mats.ic} />
      <Box size={[3.0, 0.25, 1.8]} position={[-7.6, TOP + 0.12, -10.6]} material={mats.tab} />
      {/* Conversor USB-serie (QFN 5×5). */}
      <Box size={[5, 0.9, 5]} position={[-10.4, TOP + 0.45, 3.2]} material={mats.ic} />
      {/* Diodo de protección (SOD-123). */}
      <Box size={[2.7, 1.1, 1.6]} position={[-19.4, TOP + 0.55, -9.4]} material={mats.ic} />

      {/* LEDs 0805: alimentación (rojo) y GPIO2 (azul), según la corriente simulada. */}
      <mesh geometry={boxGeo} scale={[1.25, 0.6, 2]} position={[-2.6, TOP + 0.3, 5.0]}>
        <meshStandardMaterial color="#7a1712" roughness={0.3} emissive="#ff2a1a" emissiveIntensity={pwr * 3} toneMapped={false} />
      </mesh>
      <mesh geometry={boxGeo} scale={[1.25, 0.6, 2]} position={[-2.6, TOP + 0.3, -7.0]}>
        <meshStandardMaterial color="#16306e" roughness={0.3} emissive="#3a7bff" emissiveIntensity={io2 * 3} toneMapped={false} />
      </mesh>
      <pointLight position={[-2.6, TOP + 3, 5]} color="#ff2a1a" intensity={pwr * 40} distance={25} decay={2} />
      <pointLight position={[-2.6, TOP + 3, -7]} color="#3a7bff" intensity={io2 * 60} distance={30} decay={2} />

      {SMD_0603.map(([x, z, rot], i) => (
        <group key={i} position={[x, TOP + 0.4, z]} rotation-y={rot ? Math.PI / 2 : 0}>
          <Box size={[1.0, 0.8, 0.8]} position={[0, 0, 0]} material={mats.cap} />
          <Box size={[0.3, 0.82, 0.82]} position={[-0.65, 0, 0]} material={mats.capEnd} />
          <Box size={[0.3, 0.82, 0.82]} position={[0.65, 0, 0]} material={mats.capEnd} />
        </group>
      ))}
    </group>
  );
}

export const Esp32Model = memo(Esp32ModelImpl);
