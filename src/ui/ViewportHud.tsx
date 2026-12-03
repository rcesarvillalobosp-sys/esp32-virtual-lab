import { useEffect } from 'react';
import { PITCH } from '../core/geometry';
import { getDefinition } from '../core/registry';
import { useLab, useNetlist, useSolution } from '../store/labStore';
import { Icon } from './glyphs';

const mm = (v: number) => v.toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Indicación contextual: qué hace el próximo clic. */
function ContextHint() {
  const tool = useLab((s) => s.tool);
  const placement = useLab((s) => s.placement);
  const draft = useLab((s) => s.wireDraft);
  const nl = useNetlist();
  let text: string | null = null;
  if (placement) {
    const name = getDefinition(placement.type)?.shortName ?? '';
    text = `Colocando ${name}: clic para soltar, R gira, Mayús + clic coloca varias, Esc cancela.`;
  } else if (tool === 'wire' && draft) {
    const p = nl.pins.get(`${draft.from.instance}/${draft.from.pin}`);
    const probe = p?.pin.role === 'meter';
    text = `${probe ? 'Punta' : 'Cable'} desde ${p ? `${p.instance.label}.${p.pin.label}` : '…'}: clic en el terminal de destino. Esc cancela.`;
  } else if (tool === 'wire') {
    text = 'Cable: clic en un pin, pata, hueco o borne para empezar.';
  }
  if (!text) return null;
  return (
    <div className="pointer-events-none absolute left-3 top-3 max-w-[70%] rounded-[4px] bg-raised/95 px-3 py-1.5 text-[13px] text-ink shadow-[0_0_0_1px_rgba(8,120,138,0.45),0_4px_14px_rgba(20,40,40,0.12)]">
      {text}
    </div>
  );
}

function EngineState() {
  const sim = useSolution();
  const errors = sim.issues.filter((i) => i.severity === 'error').length;
  const state =
    sim.status === 'empty'
      ? { dot: 'bg-ink-faint', text: 'Sin circuito' }
      : sim.status === 'no-converge'
        ? { dot: 'bg-fault', text: 'No converge' }
        : sim.status === 'no-sources'
          ? { dot: 'bg-ink-faint', text: 'Sin alimentación' }
          : { dot: errors ? 'bg-fault' : 'bg-cont', text: 'Simulando' };
  return (
    <span
      className="ml-auto flex min-w-0 items-center gap-1.5 truncate px-3"
      title="Motor eléctrico propio: análisis nodal modificado (MNA) en continua, con Newton-Raphson para diodos y LED."
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${state.dot}`} />
      <span className="text-ink">{state.text}</span>
      {sim.status !== 'empty' && (
        <span className="hidden font-mono text-[11px] text-ink-faint min-[1300px]:inline">
          MNA · {Math.max(0, sim.nodes - 1)} nodos · {sim.iterations} iter.
        </span>
      )}
    </span>
  );
}

function StatusStrip() {
  const cursor = useLab((s) => s.cursor);
  const parts = useLab((s) => s.doc.order.length);
  const wires = useLab((s) => s.doc.wireOrder.length);
  const cell = 'flex shrink-0 items-center gap-1.5 px-3';
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex h-7 items-center divide-x divide-seam overflow-hidden whitespace-nowrap border-t border-seam bg-panel/90 text-[12px] text-ink-dim backdrop-blur-sm">
      <span className={`${cell} min-w-[190px] font-mono text-[11.5px]`}>
        {cursor ? (
          <>
            <span className="text-ink-faint">X</span> {mm(cursor.x)} <span className="ml-2 text-ink-faint">Z</span> {mm(cursor.z)}
            <span className="text-ink-faint">mm</span>
          </>
        ) : (
          <span className="text-ink-faint">Cursor fuera de la mesa</span>
        )}
      </span>
      <span className={`${cell} max-[1100px]:hidden`}>Rejilla {mm(PITCH)} mm</span>
      <span className={cell}>
        {parts} piezas, {wires} cables
      </span>
      <EngineState />
    </div>
  );
}

function NoticeToast() {
  const notice = useLab((s) => s.notice);
  const clear = () => useLab.setState({ notice: null });
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(clear, notice.tone === 'error' ? 9000 : 4500);
    return () => clearTimeout(t);
  }, [notice]);
  if (!notice) return null;
  const tone =
    notice.tone === 'error'
      ? 'bg-fault-soft text-[#7d1f18] shadow-[0_0_0_1px_rgba(195,53,42,0.5)]'
      : notice.tone === 'warning'
        ? 'bg-amber-soft text-[#5f3c06] shadow-[0_0_0_1px_rgba(168,104,10,0.45)]'
        : 'bg-raised text-ink shadow-[0_0_0_1px_var(--color-seam-strong)]';
  return (
    <div role="status" className={`absolute bottom-10 right-3 flex max-w-[460px] items-start gap-3 rounded-[4px] px-3 py-2 text-[13px] leading-snug ${tone}`}>
      <span>{notice.text}</span>
      <button onClick={clear} className="mt-0.5 shrink-0 opacity-60 hover:opacity-100" aria-label="Cerrar aviso">
        <Icon.Close width={13} height={13} />
      </button>
    </div>
  );
}

export function ViewportHud() {
  return (
    <>
      <ContextHint />
      <NoticeToast />
      <StatusStrip />
    </>
  );
}
