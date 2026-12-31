/**
 * The text of the rule the database makes from a merchant: without outer spaces, and at most
 * 60 characters, counted as it counts them.
 */
export const ruleText = (merchant: string): string => Array.from(merchant.trimStart()).slice(0, 60).join('').trimEnd();

/** The banks whose notices the mail script reads, written as compared below. */
const READ_BY_MAIL = ['popular', 'banesco', 'santacruz'];

/** As the database matches the bank of an account with that of a notice (`fin_ingest_same_bank`). */
export function readByMail(bank: string): boolean {
  const written = plainText(bank).replace(/^banco (de )?/, '').replaceAll(' ', '');
  return READ_BY_MAIL.some((read) => written.startsWith(read));
}

/** As the database compares rules: without accents or capitals, single spaces. */
export const plainText = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
