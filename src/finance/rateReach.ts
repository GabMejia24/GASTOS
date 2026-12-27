import { addMonths, currentMonth, monthName } from './months.ts';

/**
 * Which months a change of `month` reaches, as fin_set_rate and fin_rate_for do it: a past
 * month is pinned apart from the ones after it, a later stored rate keeps its month and the
 * ones after, and the months before the first rate use that one.
 * `first` is the earliest stored month; `next`, the earliest stored after `month`, which
 * only matters when `month` is not past.
 */
export function rateReach(month: string, first: string | null, next: string | null, today = currentMonth()): string {
  if (first === null) return 'Es la primera tasa: vale para todos los meses.';
  const past = month < today;
  const before = first >= month;
  if (past) return before ? 'Cambia este mes y los anteriores. Los siguientes no cambian.' : 'Solo cambia este mes.';
  if (next === null) return before ? 'Vale para todos los meses.' : 'Los meses siguientes empiezan con esta tasa.';

  const own = monthName(next).toLowerCase();
  if (next === addMonths(month, 1)) {
    return before
      ? 'Cambia este mes y los anteriores. Los siguientes no cambian.'
      : `Solo cambia este mes: ${own} ya tiene su propia tasa.`;
  }
  return before
    ? `Vale para este mes, los anteriores y los siguientes hasta antes de ${own}, que conserva su propia tasa.`
    : `Vale hasta antes de ${own}, que conserva su propia tasa.`;
}
