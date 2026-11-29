import { useEffect, useRef, useState, type ReactNode } from 'react';

export type FieldProps = {
  label: string;
  value: string | number;
  onCommit: (value: string | number) => void;
  type?: 'text' | 'number' | 'color';
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  hint?: ReactNode;
};

function clamp(value: number, min: number | undefined, max: number | undefined): number {
  return Math.min(max ?? Number.POSITIVE_INFINITY, Math.max(min ?? Number.NEGATIVE_INFINITY, value));
}

function display(value: string | number, type: FieldProps['type'], step: number | undefined): string {
  if (type !== 'number') return String(value);
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return String(value);
  const decimals = step === undefined ? 2 : Math.max(0, Math.min(3, Math.ceil(-Math.log10(step))));
  const fixed = numeric.toFixed(decimals);
  return fixed.includes('.') ? fixed.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : fixed;
}

export function Field({ label, value, onCommit, type = 'text', min, max, step, disabled, hint }: FieldProps) {
  const [draft, setDraft] = useState(() => display(value, type, step));
  const dirty = useRef(false);
  const sent = useRef<string | null>(null);

  useEffect(() => {
    setDraft(display(value, type, step));
    sent.current = null;
  }, [value, type, step]);

  function reset(): void {
    dirty.current = false;
    setDraft(display(value, type, step));
  }

  function commit(): void {
    if (disabled) return;
    if (!dirty.current) {
      reset();
      return;
    }
    if (type === 'number') {
      const parsed = Number(draft);
      if (!Number.isFinite(parsed)) {
        reset();
        return;
      }
      const next = clamp(parsed, min, max);
      const text = String(next);
      dirty.current = false;
      if (next === value || sent.current === text) {
        setDraft(display(next, type, step));
        return;
      }
      sent.current = text;
      setDraft(display(next, type, step));
      onCommit(next);
      return;
    }
    dirty.current = false;
    if (draft === String(value) || sent.current === draft) {
      setDraft(String(value));
      return;
    }
    sent.current = draft;
    onCommit(draft);
  }

  return (
    <label className="field">
      <span className="field__label">{label}</span>
      <input
        className="field__input"
        aria-label={label}
        type={type}
        value={draft}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onFocus={() => {
          dirty.current = false;
          setDraft(display(value, type, step));
        }}
        onChange={(event) => {
          dirty.current = true;
          setDraft(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            reset();
            event.currentTarget.blur();
          }
        }}
      />
      {hint === undefined ? null : <span className="field__hint">{hint}</span>}
    </label>
  );
}
