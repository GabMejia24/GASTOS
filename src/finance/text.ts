/**
 * The text of the rule the database makes from a merchant: without outer spaces, and at most
 * 60 characters, counted as it counts them.
 */
export const ruleText = (merchant: string): string => Array.from(merchant.trimStart()).slice(0, 60).join('').trimEnd();

/** As the database compares rules: without accents or capitals, single spaces. */
export const plainText = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
