import type { SVGProps } from 'react';
import type { CategoryId } from '../core/types';

/* ───────────── Iconos de herramientas (trazo de 1,5 px, 16×16) ───────────── */

type IconProps = SVGProps<SVGSVGElement>;
const base = (p: IconProps) => ({
  width: 16,
  height: 16,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  ...p,
});

export const Icon = {
  Select: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M3.5 2.5l8.5 5-3.8 1 2.3 4.2-1.6.8-2.2-4.2L4 12z" />
    </svg>
  ),
  Wire: (p: IconProps) => (
    <svg {...base(p)}>
      <circle cx="3" cy="12.5" r="1.4" />
      <circle cx="13" cy="3.5" r="1.4" />
      <path d="M4.2 11.6C6 6 9 11 11.8 4.4" />
    </svg>
  ),
  Rotate: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M12.8 8.5A4.8 4.8 0 1 1 11 4.3" />
      <path d="M11.5 1.8v3h-3" />
    </svg>
  ),
  Trash: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M3 4.5h10M6.2 4.5V3h3.6v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5" />
    </svg>
  ),
  Undo: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M5 3.5L2.5 6 5 8.5" />
      <path d="M2.8 6H10a3.5 3.5 0 0 1 0 7H7" />
    </svg>
  ),
  Redo: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M11 3.5L13.5 6 11 8.5" />
      <path d="M13.2 6H6a3.5 3.5 0 0 0 0 7h3" />
    </svg>
  ),
  Focus: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3" />
      <circle cx="8" cy="8" r="1.6" />
    </svg>
  ),
  Open: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M2 12.5v-9h4l1.5 1.5H13v2" />
      <path d="M2 12.5l2-5.5h10.5l-2 5.5z" />
    </svg>
  ),
  Save: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M8 2.5v7.5M5 7l3 3 3-3" />
      <path d="M2.5 11v2.5h11V11" />
    </svg>
  ),
  Netlist: (p: IconProps) => (
    <svg {...base(p)}>
      <circle cx="3.5" cy="4" r="1.3" />
      <circle cx="3.5" cy="12" r="1.3" />
      <circle cx="12.5" cy="8" r="1.3" />
      <path d="M4.8 4H8v8H4.8M8 8h3.2" />
    </svg>
  ),
  New: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M4 2.5h5.5L12.5 5.5v8H4z" />
      <path d="M8 7.5v4M6 9.5h4" />
    </svg>
  ),
  Example: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M8 2.5a3.5 3.5 0 0 0-2 6.4V11h4V8.9a3.5 3.5 0 0 0-2-6.4z" />
      <path d="M6.5 13.5h3" />
    </svg>
  ),
  Close: (p: IconProps) => (
    <svg {...base(p)}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  ),
};

/* ───────────── Símbolos esquemáticos para el catálogo (48×32) ───────────── */

const sym = {
  width: 48,
  height: 32,
  viewBox: '0 0 48 32',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.4,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

export function PartSymbol({ type, category }: { type?: string; category: CategoryId }) {
  switch (type ?? category) {
    case 'esp32-devkit-v1':
    case 'microcontrollers':
      return (
        <svg {...sym}>
          <rect x="14" y="5" width="20" height="22" rx="1.5" />
          <path d="M14 10H8M14 16H8M14 22H8M34 10h6M34 16h6M34 22h6" />
          <path d="M20 5v3a4 4 0 0 0 8 0V5" strokeWidth="1" />
        </svg>
      );
    case 'breadboard-830':
    case 'prototyping':
      return (
        <svg {...sym}>
          <rect x="6" y="4" width="36" height="24" rx="2" />
          <path d="M6 15.9h36" strokeDasharray="1.5 2.5" strokeWidth="1" />
          {[10, 15, 20, 25, 30, 35].map((x) => (
            <g key={x} strokeWidth="2">
              <path d={`M${x} 8.5h.01M${x} 11.5h.01M${x} 20.5h.01M${x} 23.5h.01`} />
            </g>
          ))}
        </svg>
      );
    case 'resistor':
    case 'passives':
      return (
        <svg {...sym}>
          <path d="M3 16h9l2-5 4 10 4-10 4 10 4-10 4 10 2-5h9" />
        </svg>
      );
    case 'led-5mm':
    case 'actuators':
      return (
        <svg {...sym}>
          <path d="M3 18h14M31 18h14" />
          <path d="M17 11v14l12-7z" />
          <path d="M29 11v14" />
          <path d="M24 9l4-4M27.5 5.2H28v.5M29 11l4-4M32.5 7.2H33v.5" strokeWidth="1.1" />
        </svg>
      );
    case 'semiconductors':
      return (
        <svg {...sym}>
          <circle cx="26" cy="16" r="10" />
          <path d="M8 16h13M21 10v12M21 13l9-6M21 19l9 6" />
          <path d="M27.5 22.5l2.5 2.5-3.3.6" />
        </svg>
      );
    case 'env-sensors':
      return (
        <svg {...sym}>
          <path d="M21 6a3 3 0 0 1 6 0v13a5.5 5.5 0 1 1-6 0z" />
          <path d="M24 12v11" />
        </svg>
      );
    case 'motion-sensors':
      return (
        <svg {...sym}>
          <path d="M10 16a14 14 0 0 1 4-10M10 16a14 14 0 0 0 4 10M38 16a14 14 0 0 0-4-10M38 16a14 14 0 0 1-4 10" />
          <circle cx="24" cy="16" r="5" />
        </svg>
      );
    case 'force-sensors':
      return (
        <svg {...sym}>
          <path d="M6 22h36M24 4v13M19.5 12.5L24 17l4.5-4.5" />
          <path d="M10 22v5M38 22v5" />
        </svg>
      );
    case 'communications':
      return (
        <svg {...sym}>
          <path d="M24 28V14M18 8l6 6 6-6M24 14V4" />
          <path d="M14 10a12 12 0 0 0 0 12M34 10a12 12 0 0 1 0 12" />
        </svg>
      );
    case 'instruments':
      return (
        <svg {...sym}>
          <rect x="7" y="5" width="34" height="22" rx="2" />
          <path d="M11 20c3 0 3-10 6-10s3 10 6 10 3-10 6-10 3 10 6 10" />
        </svg>
      );
    default:
      return <svg {...sym} />;
  }
}
