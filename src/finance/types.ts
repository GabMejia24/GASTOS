export type Currency = 'DOP' | 'USD';
export type AccountKind = 'credit' | 'debit' | 'savings' | 'wallet' | 'cash';

export type Category = { id: string; name: string; icon: string; role: 'debts' | null; archived: boolean };

export type Account = {
  id: string;
  name: string;
  bank: string;
  kind: AccountKind;
  endings: string[];
  hasUsdLine: boolean;
  limitDop: number | null;
  limitUsd: number | null;
  closingDay: number | null;
  paymentDay: number | null;
  note: string;
  archived: boolean;
};

export type Balance = { accountId: string; currency: Currency; balance: number; notedAt: string; missingRate: boolean };

/** A null `id` gathers what has no category. */
export type CategoryMonth = {
  id: string | null;
  name: string;
  icon: string;
  archived: boolean;
  budget: number;
  spent: number;
};

export type MonthSummary = {
  month: string;
  usdRate: number | null;
  budget: number;
  spent: number;
  left: number;
  income: number;
  held: number;
  missingRate: boolean;
  categories: CategoryMonth[];
};

/** Amounts go to the database as text. */
export type AccountInput = Omit<Account, 'id' | 'archived' | 'limitDop' | 'limitUsd'> & {
  id: string | null;
  limitDop: string | null;
  limitUsd: string | null;
};

/** How a change or a read asked for by the user ended. */
export type Result = { ok: true } | { ok: false; message: string };
