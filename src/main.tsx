import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow-semi-condensed/500.css';
import '@fontsource/barlow-semi-condensed/600.css';
import '@fontsource/barlow-semi-condensed/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import './index.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';

// Solo en desarrollo: acceso desde la consola para depurar y para pruebas manuales.
if (import.meta.env.DEV) {
  void Promise.all([import('./store/labStore'), import('./scene/sceneRefs'), import('three'), import('./firmware/runtime'), import('./net/hub')]).then(
    ([store, refs, THREE, runtime, net]) => {
      Object.assign(window, { __lab: { ...store, ...refs, THREE, runtime, net } });
    },
  );
}

// Enlace directo a un proyecto de ejemplo: ?ejemplo=presencia (también iot, motor, weather…).
const EJEMPLOS = ['led', 'telemetry', 'weather', 'signals', 'motor', 'stepper', 'iot', 'presencia'] as const;
const pedido = new URLSearchParams(location.search).get('ejemplo');
if (pedido && (EJEMPLOS as readonly string[]).includes(pedido)) {
  void import('./store/labStore').then(({ useLab }) => {
    useLab.getState().loadExample(pedido as (typeof EJEMPLOS)[number]);
    history.replaceState(null, '', location.pathname);
  });
}
// ?ejemplo=arana (robot araña) o ?ejemplo=proteo (robot transformable).
if (pedido === 'arana' || pedido === 'proteo') {
  void import('./robot/viewStore').then(({ useSpiderView, useProteoView }) => {
    (pedido === 'arana' ? useSpiderView : useProteoView).getState().setOpen(true);
    history.replaceState(null, '', location.pathname);
  });
}
// ?vista=sala (planta 2D) o ?vista=3d: la persona empieza recorriendo la sala (la vista calibra
// por su cuenta con la sala vacía).
const vista = new URLSearchParams(location.search).get('vista');
if (vista === 'sala' || vista === '3d') {
  void Promise.all([import('./ui/RoomView'), import('./store/labStore')]).then(([{ useRoomView }, { useLab }]) => {
    window.setTimeout(() => {
      useLab.getState().setEnvironment({ person: { mode: 'roaming', x: 3, y: 2.3 } });
      if (vista === '3d') useRoomView.getState().setView('3d');
      useRoomView.getState().setOpen(true);
    }, 0);
  });
}

// Las texturas de la escena dibujan texto en canvas: esperar a las fuentes evita rótulos con la
// fuente de reserva.
const fontsReady = Promise.race([
  Promise.all(
    ['600 16px "Barlow Semi Condensed"', '700 16px "Barlow Semi Condensed"', '500 16px "Barlow Semi Condensed"'].map((f) =>
      document.fonts.load(f),
    ),
  ),
  new Promise((r) => setTimeout(r, 1500)),
]);

void fontsReady.then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
