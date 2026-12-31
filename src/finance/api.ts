import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  Account,
  AccountInput,
  AccountKind,
  Balance,
  Category,
  CategoryMonth,
  CategoryMovement,
  Currency,
  MailSettings,
  MailSettingsInput,
  MailStatus,
  MonthComparison,
  MonthSummary,
  MonthTop,
  MovementReview,
  Rule,
} from '@/finance/types';

export type DataClient = Pick<SupabaseClient, 'from' | 'rpc'>;

export type ApiError = { code: string; message: string };

/** The calls that change nothing. */
export interface FinanceReader {
  categories(): Promise<Category[]>;
  accounts(): Promise<Account[]>;
  balances(): Promise<Balance[]>;
  summary(month: string): Promise<MonthSummary>;
  /** The earliest month with a rate written, or null without any. */
  firstRateMonth(): Promise<string | null>;
  /** The earliest month after `month` with a rate written, or null without any. */
  nextRateMonth(month: string): Promise<string | null>;
  /** The movements of a month that make up a category, newest first; null gathers what has none. */
  categoryMovements(month: string, categoryId: string | null): Promise<CategoryMovement[]>;
  /** Why to look at the movements `categoryMovements` lists; those without anything to say may be missing. */
  movementReviews(month: string, categoryId: string | null): Promise<MovementReview[]>;
  comparison(month: string): Promise<MonthComparison>;
  /** The `count` categories where most was spent, from 1 to 20. */
  top(month: string, count: number): Promise<MonthTop>;
  rules(): Promise<Rule[]>;
  mailSettings(): Promise<MailSettings>;
  mailStatus(): Promise<MailStatus>;
}

export interface FinanceApi extends FinanceReader {
  start(): Promise<void>;
  saveCategory(c: { id: string | null; name: string; icon: string }): Promise<void>;
  archiveCategory(id: string, archived: boolean): Promise<void>;
  saveAccount(a: AccountInput): Promise<void>;
  archiveAccount(id: string, archived: boolean): Promise<void>;
  setBalance(accountId: string, currency: Currency, amount: string): Promise<void>;
  setBudget(categoryId: string, month: string, amount: string): Promise<void>;
  setRate(month: string, rate: string): Promise<void>;
  /** `always` also makes it the rule of its merchant, for the notices still to come. */
  setMovementCategory(id: string, categoryId: string, always: boolean): Promise<void>;
  saveRule(rule: { id: string | null; contains: string; categoryId: string }): Promise<void>;
  deleteRule(id: string): Promise<void>;
  saveSettings(settings: MailSettingsInput): Promise<void>;
  /** The only time the key can be seen. It replaces the one before. */
  createIngestKey(): Promise<string>;
  revokeIngestKey(): Promise<void>;
}

/** What the database uses while nothing has been saved. */
export const DEFAULT_MAIL_SETTINGS: MailSettings = {
  payrollAmount: null,
  highAmount: 10000,
  holderName: '',
  summaryEmail: true,
};

type CategoryRow = { id: string; name: string; icon: string; role: 'debts' | null; archived_at: string | null };
type AccountRow = {
  id: string;
  name: string;
  bank: string;
  kind: AccountKind;
  has_usd_line: boolean;
  limit_dop: number | null;
  limit_usd: number | null;
  closing_day: number | null;
  payment_day: number | null;
  note: string;
  archived_at: string | null;
};
type EndingRow = { account_id: string; ending: string };
type BalanceRow = { account_id: string; currency: Currency; balance: number; noted_at: string; missing_rate: boolean };
type SummaryRow = Omit<MonthSummary, 'usdRate' | 'missingRate' | 'categories'> & {
  usd_rate: number | null;
  missing_rate: boolean;
  categories: CategoryMonth[];
};

/** The keys the database names as the app does. */
type SameKeys = 'id' | 'type' | 'merchant' | 'amount' | 'currency' | 'pesos' | 'source' | 'estimated' | 'note';
type MovementRow = Pick<CategoryMovement, SameKeys> & {
  occurred_on: string;
  occurred_at: string | null;
  usd_rate: number | null;
  own_percent: number;
  own_pesos: number | null;
  account_id: string | null;
  status: 'counted' | 'held';
};
type ComparisonRow = Pick<MonthComparison, 'month' | 'previous' | 'categories'> & {
  through_day: number | null;
  current_total: number;
  previous_total: number;
  previous_full_total: number;
  missing_rate: boolean;
};
type RuleRow = { id: string; contains: string; category_id: string };
type SettingsRow = { payroll_amount: number | null; high_amount: number; holder_name: string; summary_email: boolean };
type StatusRow = Pick<MailStatus, 'connected' | 'late' | 'silent'> & {
  last_read_at: string | null;
  last_email_at: string | null;
  unread_total: number;
  unread_recent: boolean;
  unread: { bank: string; received_at: string }[];
};
type TopRow = Pick<MonthTop, 'refunds' | 'others' | 'top'> & { total_positive: number; others_count: number };

const ACCOUNT_COLUMNS =
  'id, name, bank, kind, has_usd_line, limit_dop, limit_usd, closing_day, payment_day, note, archived_at';

/**
 * `alive` turns false once this account's screens are gone. From then on nothing is sent:
 * the client would sign the request as whoever is signed in by now.
 */
export function createFinanceApi(client: DataClient, alive: () => boolean = () => true): FinanceApi {
  async function send(request: PromiseLike<unknown>): Promise<unknown> {
    // A query is only sent when awaited, so checking first is enough.
    if (!alive()) throw { code: '', message: 'cancelled' } satisfies ApiError;
    const { data, error } = (await request) as { data: unknown; error: ApiError | null };
    if (error) throw { code: error.code ?? '', message: error.message } satisfies ApiError;
    return data;
  }

  const rows = async <T>(request: PromiseLike<unknown>) => (await send(request)) as T[];
  const call = async (name: string, args?: Record<string, unknown>) => {
    await send(client.rpc(name, args));
  };

  const rateMonths = () => client.from('fin_rates').select('month');
  /** The earliest of these months. Filtered first: the types allow no filter after an order. */
  const earliest = async (query: ReturnType<typeof rateMonths>) =>
    (await rows<{ month: string }>(query.order('month').limit(1)))[0]?.month ?? null;

  return {
    start: () => call('fin_start'),

    async categories() {
      const found = await rows<CategoryRow>(
        client.from('fin_categories').select('id, name, icon, role, archived_at').order('position'),
      );
      return found.map(({ archived_at, ...category }) => ({ ...category, archived: archived_at !== null }));
    },

    async accounts() {
      const [accounts, endings] = await Promise.all([
        rows<AccountRow>(client.from('fin_accounts').select(ACCOUNT_COLUMNS).order('name')),
        rows<EndingRow>(client.from('fin_account_endings').select('account_id, ending').order('ending')),
      ]);
      return accounts.map((row) => ({
        id: row.id,
        name: row.name,
        bank: row.bank,
        kind: row.kind,
        endings: endings.filter((e) => e.account_id === row.id).map((e) => e.ending),
        hasUsdLine: row.has_usd_line,
        limitDop: row.limit_dop,
        limitUsd: row.limit_usd,
        closingDay: row.closing_day,
        paymentDay: row.payment_day,
        note: row.note,
        archived: row.archived_at !== null,
      }));
    },

    async balances() {
      const found = await rows<BalanceRow>(client.rpc('fin_account_balances'));
      return found.map((row) => ({
        accountId: row.account_id,
        currency: row.currency,
        balance: row.balance,
        notedAt: row.noted_at,
        missingRate: row.missing_rate,
      }));
    },

    async summary(month) {
      const { usd_rate, missing_rate, ...rest } = (await send(
        client.rpc('fin_month_summary', { p_month: month }),
      )) as SummaryRow;
      return { ...rest, usdRate: usd_rate, missingRate: missing_rate };
    },

    firstRateMonth: () => earliest(rateMonths()),
    nextRateMonth: (month) => earliest(rateMonths().gt('month', month)),

    async categoryMovements(month, categoryId) {
      const found = await rows<MovementRow>(
        client.rpc('fin_category_movements', { p_month: month, p_category: categoryId }),
      );
      return found.map(
        ({ occurred_on, occurred_at, usd_rate, own_percent, own_pesos, account_id, status, ...movement }) => ({
          ...movement,
          occurredOn: occurred_on,
          occurredAt: occurred_at,
          usdRate: usd_rate,
          ownPercent: own_percent,
          ownPesos: own_pesos,
          accountId: account_id,
          held: status === 'held',
        }),
      );
    },

    async movementReviews(month, categoryId) {
      const found = await rows<MovementReview>(
        client.rpc('fin_movement_reviews', { p_month: month, p_category: categoryId }),
      );
      return found.map(({ id, review }) => ({ id, review }));
    },

    async comparison(month) {
      const { through_day, current_total, previous_total, previous_full_total, missing_rate, ...rest } = (await send(
        client.rpc('fin_month_comparison', { p_month: month }),
      )) as ComparisonRow;
      return {
        ...rest,
        throughDay: through_day,
        currentTotal: current_total,
        previousTotal: previous_total,
        previousFullTotal: previous_full_total,
        missingRate: missing_rate,
      };
    },

    async top(month, count) {
      const { total_positive, others_count, ...rest } = (await send(
        client.rpc('fin_month_top', { p_month: month, p_top: count }),
      )) as TopRow;
      return { ...rest, totalPositive: total_positive, othersCount: others_count };
    },

    async rules() {
      const found = await rows<RuleRow>(client.from('fin_rules').select('id, contains, category_id'));
      return found.map(({ category_id, ...rule }) => ({ ...rule, categoryId: category_id }));
    },

    async mailSettings() {
      // Only the row of this account can be read, if it has one.
      const [row] = await rows<SettingsRow>(
        client.from('fin_settings').select('payroll_amount, high_amount, holder_name, summary_email'),
      );
      if (!row) return DEFAULT_MAIL_SETTINGS;
      return {
        payrollAmount: row.payroll_amount,
        highAmount: row.high_amount,
        holderName: row.holder_name,
        summaryEmail: row.summary_email,
      };
    },

    async mailStatus() {
      const { last_read_at, last_email_at, unread_total, unread_recent, unread, ...rest } = (await send(
        client.rpc('fin_mail_status'),
      )) as StatusRow;
      return {
        ...rest,
        lastReadAt: last_read_at,
        lastEmailAt: last_email_at,
        unreadTotal: unread_total,
        unreadRecent: unread_recent,
        unread: unread.map(({ bank, received_at }) => ({ bank, receivedAt: received_at })),
      };
    },

    setMovementCategory: (id, categoryId, always) =>
      call('fin_set_movement_category', { p_movement: id, p_category: categoryId, p_always: always }),
    saveRule: ({ id, contains, categoryId }) =>
      call('fin_save_rule', { p_id: id, p_contains: contains, p_category: categoryId }),
    deleteRule: (id) => call('fin_delete_rule', { p_id: id }),
    saveSettings: (s) =>
      call('fin_save_settings', {
        p_payroll: s.payrollAmount,
        p_high: s.highAmount,
        p_holder: s.holderName,
        p_summary: s.summaryEmail,
      }),
    createIngestKey: async () => (await send(client.rpc('fin_create_ingest_key'))) as string,
    revokeIngestKey: () => call('fin_revoke_ingest_key'),

    saveCategory: ({ id, name, icon }) => call('fin_save_category', { p_id: id, p_name: name, p_icon: icon }),
    archiveCategory: (id, archived) => call('fin_archive_category', { p_id: id, p_archived: archived }),
    saveAccount: (a) =>
      call('fin_save_account', {
        p_id: a.id,
        p_name: a.name,
        p_bank: a.bank,
        p_kind: a.kind,
        p_endings: a.endings,
        p_has_usd_line: a.hasUsdLine,
        p_limit_dop: a.limitDop,
        p_limit_usd: a.limitUsd,
        p_closing_day: a.closingDay,
        p_payment_day: a.paymentDay,
        p_note: a.note,
      }),
    archiveAccount: (id, archived) => call('fin_archive_account', { p_id: id, p_archived: archived }),
    setBalance: (accountId, currency, amount) =>
      call('fin_set_balance', { p_account: accountId, p_currency: currency, p_amount: amount }),
    setBudget: (categoryId, month, amount) =>
      call('fin_set_budget', { p_category: categoryId, p_month: month, p_amount: amount }),
    setRate: (month, rate) => call('fin_set_rate', { p_month: month, p_rate: rate }),
  };
}
