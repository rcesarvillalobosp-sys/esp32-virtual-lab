import { useEffect } from 'react';
import { focusSelection, setView } from '../scene/camera';
import { cancelPress } from '../scene/interaction';
import { useLab } from '../store/labStore';
import { saveProjectFile } from './fileio';

export const SHORTCUTS: [keys: string, action: string][] = [
  ['V', 'Herramienta de selección'],
  ['W', 'Herramienta de cable'],
  ['R', 'Girar 90° (pieza seleccionada o en la mano)'],
  ['Supr', 'Eliminar la selección'],
  ['Esc', 'Cancelar o deseleccionar'],
  ['F', 'Encuadrar la selección'],
  ['1 / 2 / 3', 'Vista perspectiva, superior o frontal'],
  ['Ctrl + Z / Ctrl + Y', 'Deshacer / rehacer'],
  ['Ctrl + S', 'Descargar el proyecto (.json)'],
  ['Mayús + clic', 'Colocar varias piezas seguidas'],
];

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const st = useLab.getState();
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();

      if (mod && k === 'z' && !e.shiftKey) return void (e.preventDefault(), st.undo());
      if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) return void (e.preventDefault(), st.redo());
      if (mod && k === 's') return void (e.preventDefault(), saveProjectFile());
      if (mod || e.altKey) return;

      switch (k) {
        case 'v':
          st.setTool('select');
          break;
        case 'w':
          st.setTool('wire');
          break;
        case 'r':
          st.rotateSelection();
          break;
        case 'delete':
        case 'backspace':
          e.preventDefault();
          st.deleteSelection();
          break;
        case 'escape':
          cancelPress();
          if (st.placement) st.cancelPlacement();
          else if (st.wireDraft) st.cancelWire();
          else if (st.selection) st.select(null);
          else if (st.tool === 'wire') st.setTool('select');
          break;
        case 'f':
          focusSelection();
          break;
        case '1':
          setView('perspective');
          break;
        case '2':
          setView('top');
          break;
        case '3':
          setView('front');
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
