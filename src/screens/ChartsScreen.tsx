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
  // What does not count yet is still something that happened this month.
  const moved = categories.some((c) => c.spent !== 0) || held > 0 || missingRate;

  return (
    <Screen title="Gráficas">
      <MonthNav />
      {missingRate && <MissingRate />}
      {moved ? (
        <>
          <Ring month={month} />
          <ChartCard title="Gasto por categoría">
            <CategoryBars categories={categories} />
          </ChartCard>
          <Comparison month={month} />
        </>
      ) : (
        <p className="card">Todavía no hay gastos en {monthWord(month).toLowerCase()}.</p>
      )}
    </Screen>
  );
}

// Kept while the app is open: coming back from a category, the page is as tall as it was.

function Ring({ month }: { month: string }) {
  const read = useRead(`top|${month}`, (api) => api.top(month, RING_PARTS), { keep: true });

  return (
    <ReadCard title="En qué se fue más" read={read}>
      {(data) => <SpendingDonut data={data} />}
    </ReadCard>
  );
}

function Comparison({ month }: { month: string }) {
  const { summary } = useFinance();
  const read = useRead(`comparison|${month}`, (api) => api.comparison(month), { keep: true });
  const title =
    month === currentMonth()
      ? 'Este mes y el anterior'
      : `${monthWord(month)} y ${monthWord(addMonths(month, -1)).toLowerCase()}`;

  return (
    <ReadCard title={title} read={read}>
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
