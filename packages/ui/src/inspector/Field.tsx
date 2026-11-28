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

export function Field({ label, value, onCommit, type = 'text', min, max, step, disabled, hint }: FieldProps) {
  const [draft, setDraft] = useState(String(value));
  const sent = useRef<string | null>(null);

  useEffect(() => {
    setDraft(String(value));
    sent.current = null;
  }, [value]);

  function commit(): void {
    if (disabled) return;
    if (type === 'number') {
      const parsed = Number(draft);
      if (!Number.isFinite(parsed)) {
        setDraft(String(value));
        return;
      }
      const next = clamp(parsed, min, max);
      const text = String(next);
      if (next === value || sent.current === text) {
        setDraft(String(next));
        return;
      }
      sent.current = text;
      setDraft(text);
      onCommit(next);
      return;
    }
    if (draft === String(value) || sent.current === draft) return;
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
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            setDraft(String(value));
            event.currentTarget.blur();
          }
        }}
      />
      {hint === undefined ? null : <span className="field__hint">{hint}</span>}
    </label>
  );
}
