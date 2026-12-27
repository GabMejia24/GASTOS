import type { AccountKind } from '@/finance/types';
import type { IconName } from '@/ui/icons';

export const KINDS: { value: AccountKind; label: string; icon: IconName }[] = [
  { value: 'credit', label: 'Crédito', icon: 'tarjeta' },
  { value: 'debit', label: 'Débito', icon: 'banco' },
  { value: 'savings', label: 'Ahorros', icon: 'moneda' },
  { value: 'wallet', label: 'Billetera', icon: 'cartera' },
  { value: 'cash', label: 'Efectivo', icon: 'moneda' },
];

export const kindOf = (kind: AccountKind) => KINDS.find((k) => k.value === kind)!;
