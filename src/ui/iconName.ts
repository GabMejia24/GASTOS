import { ICON_NAMES, type IconName } from '@/ui/icons';

const FALLBACK: IconName = 'estrella';

/** Icons are stored as text, so an unknown name must still draw something. */
export const iconName = (text: string): IconName =>
  (ICON_NAMES as string[]).includes(text) ? (text as IconName) : FALLBACK;

export const ICON_LABELS: Record<string, string> = {
  cine: 'Cine', cafe: 'Café', corazon: 'Corazón', luna: 'Luna', zapatilla: 'Zapatilla', cruz: 'Cruz médica',
  medalla: 'Medalla', cartera: 'Cartera', recibo: 'Recibo', moneda: 'Moneda', tarjeta: 'Tarjeta', banco: 'Banco',
  maletin: 'Maletín', calendario: 'Calendario', documento: 'Documento', subida: 'Subida', birrete: 'Birrete',
  libro: 'Libro', charla: 'Conversación', portatil: 'Portátil', libros: 'Libros', personas: 'Personas',
  telefono: 'Teléfono', cubiertos: 'Cubiertos', maleta: 'Maleta', casa: 'Casa', brillo: 'Brillo',
  rodillo: 'Rodillo', caja: 'Caja', hoja: 'Hoja', meditar: 'Meditación', sinmovil: 'Sin móvil',
  sonrisa: 'Sonrisa', musica: 'Música', entrada: 'Entrada', olla: 'Olla', estrella: 'Estrella',
};

export const PICKABLE_ICONS = ICON_NAMES.filter((name) => !name.startsWith('nav'));
