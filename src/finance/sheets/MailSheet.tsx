import { type FormEvent, useRef, useState } from 'react';
import { AmountField, ErrorText, SaveButton, TextField } from '@/finance/fields';
import { AMOUNT_PROBLEM, amountText, parseAmount } from '@/finance/money';
import type { MailSettings } from '@/finance/types';
import type { Answer } from '@/finance/useRead';
import { useUnchanged } from '@/finance/useUnchanged';
import { useSave } from '@/finance/useSave';
import { Sheet } from '@/ui/Sheet';

type Props = {
  /** What the form starts with. */
  settings: MailSettings;
  /** The settings as they are now. */
  current: () => Promise<Answer<MailSettings> | null>;
  onClose: () => void;
};

type Field = 'payroll' | 'high';

export function MailSheet({ settings, current, onClose }: Props) {
  const [payroll, setPayroll] = useState(() =>
    settings.payrollAmount === null ? '' : amountText(settings.payrollAmount),
  );
  const [high, setHigh] = useState(() => amountText(settings.highAmount));
  const [holder, setHolder] = useState(settings.holderName);
  const [summary, setSummary] = useState(settings.summaryEmail);
  const [problem, setProblem] = useState<{ field: Field; message: string } | null>(null);
  const payrollField = useRef<HTMLInputElement>(null);
  const highField = useRef<HTMLInputElement>(null);
  const unchanged = useUnchanged(
    settings,
    current,
    (found) => found,
    'Estos ajustes cambiaron mientras los editabas. Ciérralos y ábrelos de nuevo.',
  );
  const { busy, error, setError, save } = useSave();
  const problemOf = (field: Field) => (problem?.field === field ? problem.message : '');

  /** The amount as the database takes it, or null after saying why it cannot be. */
  function read(field: Field, text: string): string | null {
    const value = parseAmount(text, { currency: 'DOP' });
    if (value !== null && value !== '0.00') return value;
    setError('');
    setProblem({ field, message: value === null ? AMOUNT_PROBLEM : 'Escribe un monto mayor que cero.' });
    (field === 'payroll' ? payrollField : highField).current!.focus();
    return null;
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setProblem(null);
    const payrollAmount = payroll.trim() ? read('payroll', payroll) : null;
    if (payroll.trim() && payrollAmount === null) return;
    const highAmount = read('high', high);
    if (highAmount === null) return;
    void save(
      (api) => api.saveSettings({ payrollAmount, highAmount, holderName: holder, summaryEmail: summary }),
      onClose,
      unchanged,
    );
  }

  return (
    <Sheet title="Ajustes del correo" busy={busy} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <AmountField
          label="Monto de la nómina (opcional)"
          currency="DOP"
          value={payroll}
          onChange={setPayroll}
          problem={problemOf('payroll')}
          ref={payrollField}
        />
        <p className="muted hint">Se usa cuando el aviso del banco no dice cuánto te depositaron.</p>
        <AmountField
          label="Monto alto"
          currency="DOP"
          value={high}
          onChange={setHigh}
          problem={problemOf('high')}
          ref={highField}
        />
        <p className="muted hint">Los gastos desde este monto quedan para revisar, pero cuentan.</p>
        <TextField label="Nombre del titular" value={holder} onChange={setHolder} maxLength={80} />
        <p className="muted hint">Sirve para reconocer las transferencias a tus propias cuentas.</p>
        <label className="check">
          <input type="checkbox" checked={summary} onChange={(event) => setSummary(event.target.checked)} />
          Enviarme el resumen diario por correo
        </label>
        <p className="muted hint">Como mucho una vez al día, y solo si hay avisos nuevos: dice cuántos quedan por revisar.</p>
        <ErrorText>{error}</ErrorText>
        <SaveButton busy={busy}>Guardar</SaveButton>
      </form>
    </Sheet>
  );
}
