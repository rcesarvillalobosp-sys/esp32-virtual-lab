/** Si la vista del robot araña está abierta. Aparte de la vista para no cargar Rapier hasta abrirla. */
import { create } from 'zustand';

export const useSpiderView = create<{ open: boolean; setOpen: (o: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

/** Si la vista de Proteo (humanoide transformable) está abierta. */
export const useProteoView = create<{ open: boolean; setOpen: (o: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));
