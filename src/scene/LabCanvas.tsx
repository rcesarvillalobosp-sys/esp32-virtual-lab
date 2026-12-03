import { CameraControls, type CameraControlsImpl } from '@react-three/drei';
import { Canvas, useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import * as THREE from 'three';
import { useLab, type LabState } from '../store/labStore';
import { Bench, BenchLights } from './Bench';
import { rayFromClient, surfacePoint } from './geometry3d';
import {
  cancelPress,
  handlePressEnd,
  handlePressMove,
  isPressing,
  markConsumed,
  resetConsumed,
  wasConsumed,
} from './interaction';
import { NetHighlights, PinTooltip, PlacementGhost, SelectionMarker } from './Overlays';
import { PartNode } from './PartNode';
import { sceneRefs } from './sceneRefs';
import { WireDraft, Wires } from './Wires';

function Parts() {
  const order = useLab((s) => s.doc.order);
  return (
    <>
      {order.map((id) => (
        <PartNode key={id} id={id} />
      ))}
    </>
  );
}

/**
 * Eventos del lienzo que no dependen de un objeto concreto: colocar piezas, posición del cursor,
 * arrastre y clic en vacío (deseleccionar).
 */
function CanvasEvents() {
  const { camera, gl } = useThree();

  useEffect(() => {
    const dom = gl.domElement;
    sceneRefs.camera = camera;
    sceneRefs.dom = dom;
    let down: { x: number; y: number } | null = null;
    let raf = 0;
    let last: PointerEvent | null = null;

    const exclude = () => {
      const st = useLab.getState();
      const ex = new Set<string>(['__ghost']);
      if (st.drag) for (const id of [st.drag.id, ...st.drag.carried]) ex.add(id);
      return ex;
    };

    const updateCursor = () => {
      raf = 0;
      if (!last) return;
      const st = useLab.getState();
      const hit = surfacePoint(rayFromClient(camera, dom, last.clientX, last.clientY), sceneRefs.surfaces, exclude());
      if (!hit) return;
      st.setCursor({ x: hit.point.x, y: hit.point.y, z: hit.point.z });
      if (st.placement) st.movePlacement({ x: hit.point.x, z: hit.point.z });
    };

    const onMove = (e: PointerEvent) => {
      last = e;
      if (!raf) raf = requestAnimationFrame(updateCursor);
    };
    const onLeave = () => {
      useLab.getState().setCursor(null);
      useLab.getState().movePlacement(null);
      useLab.getState().setHover(null);
    };
    const onDown = (e: PointerEvent) => {
      resetConsumed();
      down = { x: e.clientX, y: e.clientY };
      const st = useLab.getState();
      if (e.button === 0 && st.placement) {
        last = e;
        updateCursor();
        useLab.getState().commitPlacement(e.shiftKey);
        // El clic ya se usó para colocar: que no seleccione también lo que hay debajo.
        markConsumed();
      }
      if (e.button === 2) {
        if (st.placement) st.cancelPlacement();
        if (st.wireDraft) st.cancelWire();
      }
    };
    const onUp = (e: PointerEvent) => {
      if (e.button !== 0 || !down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4;
      down = null;
      const st = useLab.getState();
      if (moved || wasConsumed() || isPressing() || st.placement) return;
      if (st.wireDraft) st.cancelWire();
      else st.select(null);
    };
    const onWindowMove = (e: PointerEvent) => handlePressMove(e.clientX, e.clientY);
    const onWindowUp = () => handlePressEnd();
    const onContext = (e: Event) => e.preventDefault();
    const onBlur = () => cancelPress();

    dom.addEventListener('pointermove', onMove);
    dom.addEventListener('pointerleave', onLeave);
    dom.addEventListener('pointerdown', onDown);
    dom.addEventListener('pointerup', onUp);
    dom.addEventListener('contextmenu', onContext);
    window.addEventListener('pointermove', onWindowMove);
    window.addEventListener('pointerup', onWindowUp);
    window.addEventListener('blur', onBlur);
    return () => {
      cancelAnimationFrame(raf);
      dom.removeEventListener('pointermove', onMove);
      dom.removeEventListener('pointerleave', onLeave);
      dom.removeEventListener('pointerdown', onDown);
      dom.removeEventListener('pointerup', onUp);
      dom.removeEventListener('contextmenu', onContext);
      window.removeEventListener('pointermove', onWindowMove);
      window.removeEventListener('pointerup', onWindowUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [camera, gl]);

  return null;
}

/**
 * Cámara orbital. La posición inicial se aplica UNA sola vez: antes, la referencia se
 * re-enganchaba en cada renderizado y devolvía la cámara a su sitio al pasar sobre un pin.
 */
let cameraInitialized = false;
const attachControls = (c: CameraControlsImpl | null) => {
  sceneRefs.controls = c;
  if (c && !cameraInitialized) {
    cameraInitialized = true;
    void c.setLookAt(66, 290, 205, 66, 0, -20, false);
  }
};

function CameraRig() {
  return (
    <CameraControls
      makeDefault
      ref={attachControls}
      minDistance={35}
      maxDistance={1400}
      maxPolarAngle={Math.PI / 2 - 0.06}
      dollyToCursor
      smoothTime={0.16}
      draggingSmoothTime={0.08}
    />
  );
}

/** Puntero del ratón según la herramienta, sin volver a renderizar la escena. */
function CursorStyle() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const apply = (s: LabState) => {
      const hovering = !!s.hover;
      gl.domElement.style.cursor = s.placement
        ? 'copy'
        : s.tool === 'wire'
          ? hovering
            ? 'crosshair'
            : 'cell'
          : hovering
            ? 'pointer'
            : 'default';
    };
    apply(useLab.getState());
    return useLab.subscribe(apply);
  }, [gl]);
  return null;
}

export const SCENE_BACKGROUND = '#c9d1d3';

export function LabCanvas() {
  return (
    <Canvas
      shadows="percentage"
      dpr={[1, 2]}
      frameloop="demand"
      camera={{ fov: 34, near: 4, far: 5000, position: [40, 215, 285] }}
      gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.0 }}
      onCreated={({ scene }) => {
        scene.background = new THREE.Color(SCENE_BACKGROUND);
        scene.fog = new THREE.Fog(SCENE_BACKGROUND, 1100, 3200);
      }}
    >
      <CursorStyle />
      <CameraRig />
      <CanvasEvents />
      <BenchLights />
      <Bench />
      <Parts />
      <Wires />
      <WireDraft />
      <PlacementGhost />
      <SelectionMarker />
      <NetHighlights />
      <PinTooltip />
    </Canvas>
  );
}
