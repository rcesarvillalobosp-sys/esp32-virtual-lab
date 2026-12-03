import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { PITCH } from '../../core/geometry';
import { BAND_HEX, colorBands } from '../../core/resistor';
import type { PartModelProps } from '../types';
import { RESISTOR_BODY, leadSpacing } from './definition';

const leadMat = new THREE.MeshStandardMaterial({ color: '#c9ccd1', metalness: 0.9, roughness: 0.3 });
const LEAD_R = 0.3;
const INSERT_DEPTH = 2.2;

/** Perfil del cuerpo "hueso de perro": extremos más gruesos que el centro. */
function bodyGeometry() {
  const L = RESISTOR_BODY.length;
  const R = RESISTOR_BODY.diameter / 2;
  const pts: THREE.Vector2[] = [];
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = t * L - L / 2;
    const end = Math.min(t, 1 - t);
    const bulge = end < 0.2 ? Math.sin((end / 0.2) * Math.PI) * 0.12 : 0;
    const cap = end < 0.04 ? Math.sqrt(Math.max(0, 1 - Math.pow(1 - end / 0.04, 2))) : 1;
    pts.push(new THREE.Vector2(Math.max(LEAD_R, (R * 0.92 + bulge) * cap), y));
  }
  const g = new THREE.LatheGeometry(pts, 32);
  g.rotateZ(Math.PI / 2);
  return g;
}

const BODY_GEO = bodyGeometry();

function leadPath(x0: number, xBody: number, yAxis: number) {
  const r = 0.9;
  const dir = Math.sign(xBody - x0);
  const path = new THREE.CurvePath<THREE.Vector3>();
  path.add(new THREE.LineCurve3(new THREE.Vector3(x0, -INSERT_DEPTH, 0), new THREE.Vector3(x0, yAxis - r, 0)));
  path.add(
    new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(x0, yAxis - r, 0),
      new THREE.Vector3(x0, yAxis, 0),
      new THREE.Vector3(x0 + dir * r, yAxis, 0),
    ),
  );
  path.add(new THREE.LineCurve3(new THREE.Vector3(x0 + dir * r, yAxis, 0), new THREE.Vector3(xBody, yAxis, 0)));
  return new THREE.TubeGeometry(path, 24, LEAD_R, 8, false);
}

function ResistorModelImpl({ params }: PartModelProps) {
  const span = leadSpacing(params) * PITCH;
  const ohms = Number(params.resistance) || 220;
  const tol = Number(params.tolerance) || 5;
  const metalFilm = tol <= 2;
  const yAxis = RESISTOR_BODY.lift + RESISTOR_BODY.diameter / 2;
  const L = RESISTOR_BODY.length;

  const leads = useMemo(
    () => [leadPath(0, span / 2 - L / 2 + 0.2, yAxis), leadPath(span, span / 2 + L / 2 - 0.2, yAxis)],
    [span, yAxis, L],
  );

  const bands = useMemo(() => {
    const colors = colorBands(ohms, tol);
    const n = colors.length;
    const positions = n === 4 ? [0.2, 0.32, 0.44, 0.8] : [0.18, 0.28, 0.38, 0.48, 0.8];
    return colors.map((c, i) => ({ color: BAND_HEX[c], t: positions[i], metal: c === 'gold' || c === 'silver' }));
  }, [ohms, tol]);

  return (
    <group>
      {leads.map((g, i) => (
        <mesh key={i} geometry={g} material={leadMat} castShadow />
      ))}
      <group position={[span / 2, yAxis, 0]}>
        <mesh geometry={BODY_GEO} castShadow receiveShadow>
          <meshPhysicalMaterial
            color={metalFilm ? '#5f8fcf' : '#d6bf94'}
            roughness={0.45}
            clearcoat={0.6}
            clearcoatRoughness={0.35}
          />
        </mesh>
        {bands.map((b, i) => (
          <mesh key={i} position={[b.t * L - L / 2, 0, 0]} rotation-z={Math.PI / 2}>
            <cylinderGeometry args={[RESISTOR_BODY.diameter / 2 * 0.95, RESISTOR_BODY.diameter / 2 * 0.95, 0.5, 32, 1, true]} />
            <meshStandardMaterial
              color={b.color}
              roughness={b.metal ? 0.25 : 0.5}
              metalness={b.metal ? 0.8 : 0}
              side={THREE.DoubleSide}
            />
          </mesh>
        ))}
      </group>
    </group>
  );
}

export const ResistorModel = memo(ResistorModelImpl);
