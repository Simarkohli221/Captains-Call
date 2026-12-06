import { useEffect, useId, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { SearchIcon } from './icons';
import { cx } from './ui';

const control =
  'min-h-10 w-full rounded-md border border-line-strong bg-surface-950 px-3 text-sm text-ink placeholder:text-ink-muted transition-colors hover:border-ink-muted focus:border-pitch-500 focus:outline-none';

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={htmlFor} className="block text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-ink-muted">{hint}</p>}
    </div>
  );
}

export function SelectField({
  label,
  hint,
  children,
  className,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string; hint?: ReactNode }) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <select id={id} className={cx(control, 'pr-8', className)} {...props}>
        {children}
      </select>
    </Field>
  );
}

export function TextField({
  label,
  hint,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode }) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <input id={id} className={cx(control, className)} {...props} />
    </Field>
  );
}

/**
 * Text input that reports its value after the user pauses typing.
 * Keeps its own text so typing stays responsive while results load.
 */
export function DebouncedInput({
  label,
  value,
  onCommit,
  delay = 350,
  search,
  hint,
  list,
  placeholder,
  minLength = 0,
}: {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  delay?: number;
  search?: boolean;
  hint?: ReactNode;
  list?: string;
  placeholder?: string;
  /** Values shorter than this (but non-empty) are not committed. */
  minLength?: number;
}) {
  const id = useId();
  const [text, setText] = useState(value);

  // Follow external changes (e.g. "Clear filters" or back/forward navigation).
  // Keeps a trailing space the user is still typing when the committed value matches.
  useEffect(() => setText((current) => (current.trim() === value ? current : value)), [value]);

  useEffect(() => {
    const trimmed = text.trim();
    if (trimmed === value) return;
    if (trimmed.length > 0 && trimmed.length < minLength) return;
    const timer = window.setTimeout(() => onCommit(trimmed), delay);
    return () => window.clearTimeout(timer);
  }, [text, value, delay, onCommit, minLength]);

  const tooShort = text.trim().length > 0 && text.trim().length < minLength;
  return (
    <Field label={label} htmlFor={id} hint={tooShort ? `Type at least ${minLength} characters` : hint}>
      <div className="relative">
        {search && <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />}
        <input
          id={id}
          type={search ? 'search' : 'text'}
          value={text}
          list={list}
          placeholder={placeholder}
          autoComplete="off"
          onChange={(event) => setText(event.target.value)}
          className={cx(control, search && 'pl-9')}
        />
      </div>
    </Field>
  );
}
