import type { ApiError } from '@/finance/api';

export const NEEDS_CONNECTION = 'Necesitas conexión para guardar cambios.';
export const LOAD_FAILED = 'No se pudieron cargar tus datos.';
export const MONTH_FAILED = 'No se pudo cargar ese mes. Inténtalo de nuevo.';
export const REFRESH_FAILED = 'No se pudieron actualizar tus datos.';
export const SAVED_NOT_REFRESHED = 'Guardado, pero no se pudieron actualizar los números.';
export const LIST_FAILED = 'No se pudieron cargar los gastos.';
export const LIST_STALE = 'Esta lista puede estar desactualizada.';
export const CHART_FAILED = 'No se pudo cargar esta gráfica.';
export const CHART_STALE = 'Esta gráfica puede estar desactualizada.';
export const STATUS_FAILED = 'No se pudo cargar el estado del correo.';
export const STATUS_STALE = 'El estado del correo puede estar desactualizado.';
export const SETTINGS_FAILED = 'No se pudieron cargar los ajustes del correo.';
export const SETTINGS_STALE = 'Los ajustes del correo pueden estar desactualizados.';
export const RULES_FAILED = 'No se pudieron cargar las reglas.';
export const RULES_STALE = 'Esta lista de reglas puede estar desactualizada.';
export const UNKNOWN_OUTCOME = 'No sabemos si se guardó. Revisa la pantalla antes de repetirlo.';
const REFUSED = 'No se pudo guardar. Inténtalo de nuevo en un momento.';

const MESSAGES: Record<string, string> = {
  not_found: 'Eso ya no está. Revisa la pantalla e inténtalo otra vez.',
  category_archived: 'Esta categoría está archivada. Recupérala para usarla.',
  ending_taken: 'Otra cuenta de ese banco ya usa esa terminación.',
  category_required: 'Esta categoría no se puede archivar: ahí van los préstamos.',
  kind_fixed: 'El tipo de cuenta no se puede cambiar. Archívala y crea otra.',
  no_usd_line: 'Esta tarjeta no tiene línea en dólares.',
  invalid_type: 'Este movimiento no lleva categoría.',
  missing_value: 'Falta un dato para guardar. Revísalo e inténtalo otra vez.',
  invalid_merchant:
    'El nombre de este comercio es muy corto para usarlo siempre. Apaga esa opción y guarda solo este gasto.',
};

/** Five characters: the database itself answered, so nothing was saved. */
const SQLSTATE = /^[0-9A-Z]{5}$/;

/** Whether a request was given up on after its time limit: the user has waited enough. */
export const ranOutOfTime = (error: unknown) =>
  ((error ?? {}) as Partial<ApiError>).message?.startsWith('AbortError') ?? false;

/** Why a change that was sent did not end well. */
export function errorMessage(error: unknown): string {
  const { code = '', message = '' } = (error ?? {}) as Partial<ApiError>;
  if (Object.hasOwn(MESSAGES, message)) return MESSAGES[message]!;
  // The database names the index that refused the repeat.
  if (code === '23505' && message.includes('fin_categories')) return 'Ya tienes una categoría con ese nombre.';
  if (code === '23505' && message.includes('fin_rules')) return 'Ya tienes una regla con ese texto.';
  if (code === '23514' && message.includes('fin_rules')) return 'El texto de la regla necesita al menos 2 letras o números.';
  // Anything else, such as a lost answer or a gateway's, may come after the change was saved.
  return SQLSTATE.test(code) ? REFUSED : UNKNOWN_OUTCOME;
}
