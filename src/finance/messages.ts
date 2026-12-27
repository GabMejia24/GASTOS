import type { ApiError } from '@/finance/api';

export const NEEDS_CONNECTION = 'Necesitas conexión para guardar cambios.';
export const LOAD_FAILED = 'No se pudieron cargar tus datos.';
export const MONTH_FAILED = 'No se pudo cargar ese mes. Inténtalo de nuevo.';
export const REFRESH_FAILED = 'No se pudieron actualizar tus datos.';
export const SAVED_NOT_REFRESHED = 'Guardado, pero no se pudieron actualizar los números.';
const UNKNOWN = 'No se pudo guardar. Inténtalo de nuevo en un momento.';

const MESSAGES: Record<string, string> = {
  not_found: 'Eso ya no está. Revisa la pantalla e inténtalo otra vez.',
  ending_taken: 'Otra cuenta de ese banco ya usa esa terminación.',
  category_required: 'Esta categoría no se puede archivar: ahí van los préstamos.',
  kind_fixed: 'El tipo de cuenta no se puede cambiar. Archívala y crea otra.',
  no_usd_line: 'Esta tarjeta no tiene línea en dólares.',
};

export function isConnectionError(error: unknown) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const message = (error as Partial<ApiError> | null)?.message ?? '';
  return /fetch|network|load failed/i.test(message);
}

export function errorMessage(error: unknown): string {
  if (isConnectionError(error)) return NEEDS_CONNECTION;
  const { code, message = '' } = (error ?? {}) as Partial<ApiError>;
  if (Object.hasOwn(MESSAGES, message)) return MESSAGES[message]!;
  // The database names the index that refused the repeat.
  if (code === '23505' && message.includes('fin_categories')) return 'Ya tienes una categoría con ese nombre.';
  return UNKNOWN;
}
