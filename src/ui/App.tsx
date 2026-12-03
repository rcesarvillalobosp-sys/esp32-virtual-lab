import '../instruments/scopeClient';
import { Group, Panel, Separator } from 'react-resizable-panels';
import { LabCanvas } from '../scene/LabCanvas';
import { BottomPanel } from './BottomPanel';
import { CatalogPanel } from './CatalogPanel';
import { Inspector } from './Inspector';
import { Toolbar } from './Toolbar';
import { useShortcuts } from './useShortcuts';
import { ViewportHud } from './ViewportHud';
import { RoomView } from './RoomView';
import { lazy, Suspense } from 'react';
import { useProteoView, useSpiderView } from '../robot/viewStore';

const SpiderView = lazy(() => import('./SpiderView'));
const ProteoView = lazy(() => import('./ProteoView'));

/**
 * Distribución: catálogo a la izquierda, mesa 3D en el centro (protagonista), propiedades a la
 * derecha y conexiones / verificación / código abajo. Todos los paneles se redimensionan.
 */
export function App() {
  const spiderOpen = useSpiderView((s) => s.open);
  const proteoOpen = useProteoView((s) => s.open);
  useShortcuts();
  return (
    <div className="flex h-full flex-col">
      <Toolbar />
      <Group orientation="horizontal" id="lab-columns" className="min-h-0 flex-1">
        <Panel id="catalog" defaultSize={250} minSize={190} maxSize={380} groupResizeBehavior="preserve-pixel-size">
          <CatalogPanel />
        </Panel>
        <Separator className="seam seam-v" />
        <Panel id="center" minSize="30">
          <Group orientation="vertical" id="lab-center" className="h-full">
            <Panel id="viewport" minSize="30">
              <div className="relative h-full w-full bg-void">
                <p className="absolute inset-0 flex items-center justify-center text-[13px] text-ink-faint">Preparando la mesa de trabajo…</p>
                <LabCanvas />
                <ViewportHud />
              </div>
            </Panel>
            <Separator className="seam h-px" />
            <Panel id="bottom" defaultSize={290} minSize={90} maxSize="70" groupResizeBehavior="preserve-pixel-size">
              <BottomPanel />
            </Panel>
          </Group>
        </Panel>
        <Separator className="seam seam-v" />
        <Panel id="inspector" defaultSize={310} minSize={240} maxSize={460} groupResizeBehavior="preserve-pixel-size">
          <Inspector />
        </Panel>
      </Group>
      <RoomView />
      {spiderOpen && (
        <Suspense fallback={null}>
          <SpiderView />
        </Suspense>
      )}
      {proteoOpen && (
        <Suspense fallback={null}>
          <ProteoView />
        </Suspense>
      )}
    </div>
  );
}
