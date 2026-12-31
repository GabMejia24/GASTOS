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

export type MovementType = 'expense' | 'refund' | 'debt_payment';

/** One movement of a category, as listed. */
export type CategoryMovement = {
  id: string;
  occurredOn: string;
  /** Null when the time is not known. */
  occurredAt: string | null;
  type: MovementType;
  merchant: string;
  amount: number;
  currency: Currency;
  /** The rate its dollars were converted with. */
  usdRate: number | null;
  /** Null without a rate. */
  pesos: number | null;
  ownPercent: number;
  /** What it adds to the spending of the category: negative for a refund, null without a rate. */
  ownPesos: number | null;
  accountId: string | null;
  /** Listed, but it does not count. */
  held: boolean;
  source: 'manual' | 'email' | 'fixed';
  estimated: boolean;
  note: string;
};

export type MonthComparison = {
  month: string;
  previous: string;
  /** The day the month in progress has reached; null for any other month. */
  throughDay: number | null;
  currentTotal: number;
  /** Up to the same day as the month in progress. */
  previousTotal: number;
  previousFullTotal: number;
  missingRate: boolean;
  categories: { id: string | null; name: string; icon: string; archived: boolean; current: number; previous: number }[];
};

export type MonthTop = {
  totalPositive: number;
  /** The sum of the categories where refunds were more than the spending: zero or less. */
  refunds: number;
  others: number;
  othersCount: number;
  top: { id: string | null; name: string; icon: string; spent: number }[];
};

/** Why to look at a movement; empty when there is nothing to. */
export type MovementReview = { id: string; review: string[] };

/** How a change or a read asked for by the user ended. */
export type Result = { ok: true } | { ok: false; message: string };

export type MailStatus = {
  /** There is a key for the script to sign in with. */
  connected: boolean;
  lastReadAt: string | null;
  lastEmailAt: string | null;
  /** Too long without a reading. */
  late: boolean;
  /** Too long without a notice from any bank. */
  silent: boolean;
  /** Notices of the last 30 days that were not understood, so they are in no total. */
  unreadTotal: number;
  /** Any of them arrived in the last 7 days. */
  unreadRecent: boolean;
  /** The latest of them, newest first. */
  unread: { bank: string; receivedAt: string }[];
};

export type MailSettings = {
  payrollAmount: number | null;
  highAmount: number;
  holderName: string;
  summaryEmail: boolean;
};

/** Amounts go to the database as text. */
export type MailSettingsInput = Omit<MailSettings, 'payrollAmount' | 'highAmount'> & {
  payrollAmount: string | null;
  highAmount: string;
};

/** A merchant that contains this text goes to this category. */
export type Rule = { id: string; contains: string; categoryId: string };
