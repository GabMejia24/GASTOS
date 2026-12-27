import type { ReactNode } from 'react';

// Line icons: the ones to pick for a category, and those of the navigation.
// Each keeps its own viewBox and stroke width.

interface IconDef {
  viewBox: string;
  strokeWidth: number;
  body: ReactNode;
}

const ICONS = {
  cine: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <rect x="3" y="9" width="18" height="11" rx="1.5" />
      <path d="M3 9l17-4.500M7.500 7.800l2 -3M12.500 6.500l2-3M10.500 12.500v4l3.500-2z" />
      </>
    ),
  },
  cafe: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M5 9h12v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4zM17 10.500h1.500a2.300 2.300 0 0 1 0 4.500H17M9 3.500v2.500M13 3.500v2.500" />
      </>
    ),
  },
  corazon: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M12 20s-7.500-4.600-7.500-10A4.200 4.200 0 0 1 12 7.300 4.200 4.200 0 0 1 19.500 10c0 5.400-7.500 10-7.500 10z" />
      </>
    ),
  },
  luna: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M19.500 14.500A8 8 0 1 1 9.500 4.500a6.500 6.500 0 0 0 10 10z" />
      </>
    ),
  },
  zapatilla: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M3 17.500V8.500l3 1.500c1.200.8 2.700.6 3.500-1l.8-1.500 4.200 4.800 4.500 1.200c1.500.4 2 1.500 2 3v1zM11 10.500l1.700-1M13 12.700l1.700-1" />
      </>
    ),
  },
  cruz: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M9.500 4h5v5.500H20v5h-5.500V20h-5v-5.500H4v-5h5.500z" />
      </>
    ),
  },
  medalla: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <circle cx="12" cy="15" r="5" />
      <path d="M8.800 11L5.500 3h4l2.500 5.500L14.500 3h4l-3.300 8" />
      </>
    ),
  },
  cartera: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 7a2.300 2.300 0 0 1 2-2.500h10V7M20 11.500h-4a2 2 0 0 0 0 4h4" />
      </>
    ),
  },
  recibo: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" />
      </>
    ),
  },
  moneda: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M14.600 9.300c-.5-1-1.500-1.400-2.600-1.400-1.500 0-2.500.8-2.500 2 0 2.800 5.200 1.500 5.200 4.300 0 1.200-1.200 2-2.700 2-1.300 0-2.300-.5-2.800-1.500M12 6.200v1.700M12 16.200v1.700" />
      </>
    ),
  },
  tarjeta: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <rect x="3" y="5.5" width="18" height="13" rx="2" />
      <path d="M3 10h18M7 15h3" />
      </>
    ),
  },
  banco: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M3 9.500L12 4l9 5.500zM4.500 20h15M6.500 10v7M12 10v7M17.500 10v7" />
      </>
    ),
  },
  maletin: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <rect x="3" y="7.5" width="18" height="12" rx="2" />
      <path d="M9 7.500V5h6v2.500M3 13h18" />
      </>
    ),
  },
  calendario: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M4 10h16M8.500 3v4M15.500 3v4" />
      </>
    ),
  },
  documento: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" />
      </>
    ),
  },
  subida: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M4 17l5.500-6 4 3.500L20 7M15 7h5v5" />
      </>
    ),
  },
  birrete: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M2.500 9.500L12 5l9.500 4.500L12 14zM6.500 11.500V16c1.500 1.500 3.500 2 5.500 2s4-.5 5.500-2v-4.500M21.500 9.500V15" />
      </>
    ),
  },
  libro: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M12 6.500C10 5 7 4.500 3.500 4.500v13C7 17.500 10 18 12 19.500c2-1.500 5-2 8.500-2v-13C17 4.500 14 5 12 6.500zM12 6.500v13" />
      </>
    ),
  },
  charla: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M4 5h16v11h-9l-4.500 4v-4H4zM8 9h8M8 12h5" />
      </>
    ),
  },
  portatil: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <rect x="5" y="5" width="14" height="10" rx="1.5" />
      <path d="M2.500 19h19" />
      </>
    ),
  },
  libros: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M4 4h4v16H4zM8 4h4v16H8zM13.500 5.500l3.700-1 4 15-3.700 1z" />
      </>
    ),
  },
  personas: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 19c0-3.500 2.500-5.500 6-5.500s6 2 6 5.500M15.500 5a3.200 3.200 0 0 1 0 6M17.500 14c2.200.7 3.500 2.500 3.500 5" />
      </>
    ),
  },
  telefono: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M6 3.500h3.500L11 8 8.800 9.600a11 11 0 0 0 5.600 5.600L16 13l4.500 1.500V18a2.500 2.500 0 0 1-2.700 2.500C10.500 20 4 13.500 3.500 6.200A2.500 2.500 0 0 1 6 3.500z" />
      </>
    ),
  },
  cubiertos: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-2 1-3.500 4-3.500 7.500 0 1.500 1 2.500 3.500 2.500" />
      </>
    ),
  },
  maleta: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <rect x="5" y="7.5" width="14" height="12.5" rx="2" />
      <path d="M9 7.500V4h6v3.500M9 11.500v5M15 11.500v5" />
      </>
    ),
  },
  casa: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M3.500 11.500L12 4l8.500 7.500M5.500 10v10h13V10M10 20v-6h4v6" />
      </>
    ),
  },
  brillo: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M11 4l1.800 5.200L18 11l-5.200 1.800L11 18l-1.800-5.200L4 11l5.200-1.800zM19 16v5M16.500 18.500h5" />
      </>
    ),
  },
  rodillo: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <rect x="4" y="4" width="13" height="5" rx="1" />
      <path d="M17 6.500h3V12h-8v3M10.500 15h3v6h-3z" />
      </>
    ),
  },
  caja: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9" />
      </>
    ),
  },
  hoja: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M7 18C3 10 10 4.500 20 4.500 20.500 14 15 20.500 7 18zM4 21c2-5 5.500-8.500 10-10.500" />
      </>
    ),
  },
  meditar: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <circle cx="12" cy="5.5" r="2.3" />
      <path d="M12 10c-2.500 0-3.300 1.800-3.800 4L5 16M12 10c2.500 0 3.300 1.800 3.800 4l3.200 2M9 14v2.500c-2.500.5-4 1.500-4 3h14c0-1.500-1.500-2.500-4-3V14" />
      </>
    ),
  },
  sinmovil: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <rect x="7" y="3" width="10" height="18" rx="2" />
      <path d="M3.500 4.500l17 16" />
      </>
    ),
  },
  sonrisa: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8.500 14c1.800 2.700 5.200 2.700 7 0M9 9.500v.6M15 9.500v.6" />
      </>
    ),
  },
  musica: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M9 17.500V5.500l10-2v12" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <circle cx="16.5" cy="15.5" r="2.5" />
      </>
    ),
  },
  entrada: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M3 7h18v3.300a1.800 1.800 0 0 0 0 3.400V17H3v-3.300a1.800 1.800 0 0 0 0-3.400zM14 7v10" />
      </>
    ),
  },
  olla: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M5 10h14v7a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3zM2.500 12H5M19 12h2.500M9 4v3M12 3v4M15 4v3" />
      </>
    ),
  },
  estrella: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M12 3l2.700 5.700 6.100.8-4.500 4.300 1.100 6.200L12 17l-5.400 3 1.100-6.200L3.200 9.500l6.100-.8z" />
      </>
    ),
  },
  navAnterior: {
    viewBox: '0 0 24 24',
    strokeWidth: 2,
    body: <path d="M15 5l-7 7 7 7" />,
  },
  navSiguiente: {
    viewBox: '0 0 24 24',
    strokeWidth: 2,
    body: <path d="M9 5l7 7-7 7" />,
  },
  navInicio: {
    viewBox: '0 0 22 22',
    strokeWidth: 1.6,
    body: (
      <>
      <path d="M3 10.500L11 3.500l8 7M5 9v10h12V9M9 19v-5h4v5" />
      </>
    ),
  },
  navGraficas: {
    viewBox: '0 0 22 22',
    strokeWidth: 1.6,
    body: <path d="M3 19h16M6 15.500v-5M11 15.500V4M16 15.500V8" />,
  },
  // The strokes of "cartera", in its own viewBox.
  navCuentas: {
    viewBox: '0 0 24 24',
    strokeWidth: 1.7,
    body: (
      <>
      <path d="M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 7a2.300 2.300 0 0 1 2-2.500h10V7M20 11.500h-4a2 2 0 0 0 0 4h4" />
      </>
    ),
  },
  navAjustes: {
    viewBox: '0 0 22 22',
    strokeWidth: 1.6,
    body: (
      <>
      <path d="M3 7h9M17 7h2M3 15h2M10 15h9" />
      <circle cx="14.5" cy="7" r="2.5" />
      <circle cx="7.5" cy="15" r="2.5" />
      </>
    ),
  },
} as const satisfies Record<string, IconDef>;

export type IconName = keyof typeof ICONS;

export const ICON_NAMES: IconName[] = Object.keys(ICONS) as IconName[];

export function Icon({ name, title }: { name: IconName; title?: string }) {
  const icon = ICONS[name];
  const accessibility =
    title === undefined
      ? { 'aria-hidden': 'true' as const }
      : { role: 'img' as const, 'aria-label': title };

  return (
    <svg
      width="1em"
      height="1em"
      viewBox={icon.viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth={icon.strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...accessibility}
    >
      {icon.body}
    </svg>
  );
}
