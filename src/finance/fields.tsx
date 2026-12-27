import { type ReactNode, type Ref, useId } from 'react';
import { currencySymbol } from '@/finance/money';
import type { Currency } from '@/finance/types';

export function TextField({
  label,
  value,
  onChange,
  maxLength,
  placeholder,
  inputMode,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  placeholder?: string;
  inputMode?: 'numeric';
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        autoComplete="off"
        inputMode={inputMode}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

/** What is typed stays as text; `parseAmount` reads it when saving. */
export function AmountField({
  label,
  value,
  onChange,
  currency,
  problem,
  ref,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  currency?: Currency;
  /** Why what is typed cannot be saved. Whoever sets it also moves the focus here, through `ref`. */
  problem?: string;
  ref?: Ref<HTMLInputElement>;
}) {
  const id = useId();
  const symbol = `${id}-currency`;
  const message = `${id}-problem`;
  const describedBy = [currency && symbol, problem && message].filter(Boolean).join(' ');
  return (
    <>
      <div className="field">
        {/* The currency stays out of the label, which names the field. */}
        <label htmlFor={id}>
          <span>{label}</span>
        </label>
        <div className="amount">
          {currency && <span id={symbol}>{currencySymbol(currency)}</span>}
          <input
            ref={ref}
            id={id}
            value={value}
            autoComplete="off"
            inputMode="decimal"
            aria-invalid={problem ? true : undefined}
            aria-describedby={describedBy || undefined}
            onChange={(event) => onChange(event.target.value)}
          />
        </div>
      </div>
      {problem && (
        <p id={message} className="message" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

const DAYS = Array.from({ length: 31 }, (_, i) => String(i + 1));

/** A day of the month, or '' for none. */
export function DayField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Sin día</option>
        {DAYS.map((day) => (
          <option key={day} value={day}>
            {day}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Options<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="options">
      <legend>{label}</legend>
      <div>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function SaveButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button className="button large" type="submit" disabled={busy}>
      {busy ? 'Guardando' : children}
    </button>
  );
}

export function ErrorText({ children }: { children: string }) {
  return children ? (
    <p className="message" role="alert">
      {children}
    </p>
  ) : null;
}
