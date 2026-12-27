/** How much of a budget is spent, only to look at: the amounts are written beside it. */
export function BudgetBar({ spent, budget }: { spent: number; budget: number }) {
  return (
    <span className="bar" aria-hidden="true">
      <span style={{ width: `${Math.min(100, Math.max(0, (spent / budget) * 100))}%` }} />
    </span>
  );
}
