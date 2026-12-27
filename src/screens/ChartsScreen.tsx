import { CategoryBars } from '@/charts/CategoryBars';
import { ChartCard, ReadCard } from '@/charts/ChartCard';
import { MonthsComparison } from '@/charts/MonthsComparison';
import { RING_PARTS, SpendingDonut } from '@/charts/SpendingDonut';
import { useFinance } from '@/finance/FinanceProvider';
import { MissingRate } from '@/finance/MissingRate';
import { MonthNav } from '@/finance/MonthNav';
import { addMonths, currentMonth, monthWord } from '@/finance/months';
import { useRead } from '@/finance/useRead';
import { Screen } from '@/screens/Screen';

export function ChartsScreen() {
  const { month, summary } = useFinance();
  const { categories, held, missingRate } = summary;
  const spent = categories.some((c) => c.spent !== 0);
  // What does not count yet is still something that happened this month.
  const uncounted = held > 0 || missingRate;
  const name = monthWord(month).toLowerCase();

  return (
    <Screen title="Gráficas">
      <MonthNav />
      {missingRate && <MissingRate />}
      {spent ? (
        <>
          <Ring month={month} />
          <ChartCard title="Gasto por categoría">
            <CategoryBars categories={categories} />
          </ChartCard>
        </>
      ) : (
        <p className="card">
          {uncounted ? `No hay gastos contados en ${name}.` : `Todavía no hay gastos en ${name}.`}
        </p>
      )}
      <Comparison month={month} spent={spent} />
    </Screen>
  );
}

// Kept while the app is open: coming back from a category, the page is as tall as it was.

function Ring({ month }: { month: string }) {
  const read = useRead(`top|${month}`, (api) => api.top(month, RING_PARTS), { keep: true });

  return (
    <ReadCard title="En qué se fue más" returns read={read}>
      {(data) => <SpendingDonut data={data} />}
    </ReadCard>
  );
}

/** Without spending this month, it is only worth showing for what the previous one had. */
function Comparison({ month, spent }: { month: string; spent: boolean }) {
  const { summary } = useFinance();
  const read = useRead(`comparison|${month}`, (api) => api.comparison(month), { keep: true });
  const title =
    month === currentMonth()
      ? 'Este mes y el anterior'
      : `${monthWord(month)} y ${monthWord(addMonths(month, -1)).toLowerCase()}`;

  // A failed read is shown too: nothing else would say that something may be missing.
  if (!spent && read.status !== 'failed' && !read.data?.categories.some((c) => c.previous !== 0)) return null;

  return (
    // Both cards are read anew together, and the ring's announces it.
    <ReadCard title={title} read={read} announce={!spent}>
      {(data) => (
        <>
          <MonthsComparison data={data} />
          {/* The screen already says it when this month is the one short of a rate. */}
          {data.missingRate && !summary.missingRate && <MissingRate className="callout" />}
        </>
      )}
    </ReadCard>
  );
}
