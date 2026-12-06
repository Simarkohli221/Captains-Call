import type { ReactNode } from 'react';
import { InfoIcon } from './icons';

/** Shared presentational building blocks. No data fetching here. */

export function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

interface PanelProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Remove body padding (for full-bleed tables). */
  flush?: boolean;
  id?: string;
}

/** The standard card: one border, square-ish corners, optional header. */
export function Panel({ title, subtitle, actions, children, className, flush, id }: PanelProps) {
  const headingId = id ? `${id}-heading` : undefined;
  return (
    <section
      id={id}
      aria-labelledby={title ? headingId : undefined}
      className={cx('rounded-lg border border-line bg-surface-900', className)}
    >
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
          <div className="min-w-0">
            {title && (
              <h2 id={headingId} className="font-display text-lg font-semibold tracking-wide text-ink uppercase">
                {title}
              </h2>
            )}
            {subtitle && <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={flush ? undefined : 'p-4 sm:p-5'}>{children}</div>
    </section>
  );
}

/** Small uppercase label above a section or headline. */
export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cx('text-[11px] font-semibold tracking-[0.2em] text-pitch-400 uppercase', className)}>{children}</p>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0 space-y-2">
        {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
        <h1 className="font-display text-3xl leading-none font-bold tracking-tight text-ink uppercase sm:text-4xl">
          {title}
        </h1>
        {description && <p className="max-w-2xl text-sm text-ink-secondary">{description}</p>}
      </div>
      {actions}
    </header>
  );
}

/** Heading for a section of a page (dashboard blocks): title, one-line description, optional link. */
export function SectionHeading({
  id,
  title,
  description,
  action,
}: {
  id: string;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
      <div className="min-w-0">
        <h2 id={id} className="font-display text-2xl leading-tight font-semibold tracking-wide text-ink uppercase">
          {title}
        </h2>
        {description && <p className="mt-0.5 text-sm text-ink-muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}

/** Small "View all →" style link used beside section headings. */
export const textLinkStyles = 'inline-flex items-center gap-1 text-sm font-semibold text-pitch-400 hover:text-pitch-300';

type TagTone ='neutral' | 'pitch' | 'trophy' | 'outline';

const tagTones: Record<TagTone, string> = {
  neutral: 'bg-surface-700 text-ink-secondary',
  pitch: 'bg-pitch-950 text-pitch-300',
  trophy: 'bg-trophy-950 text-trophy-400',
  outline: 'border border-line-strong text-ink-muted',
};

export function Tag({ children, tone = 'neutral', className }: { children: ReactNode; tone?: TagTone; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex items-center rounded px-1.5 py-0.5 text-[11px] leading-4 font-medium tracking-wide whitespace-nowrap uppercase',
        tagTones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** A labelled statistic. `value` is pre-formatted; 'N/A' is rendered muted. */
export function Stat({
  label,
  value,
  hint,
  size = 'md',
  highlight,
}: {
  label: ReactNode;
  value: string;
  hint?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  highlight?: boolean;
}) {
  const unavailable = value === 'N/A';
  const sizes = { sm: 'text-lg', md: 'text-2xl', lg: 'text-4xl sm:text-5xl' };
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium tracking-wider text-ink-muted uppercase">{label}</dt>
      <dd
        className={cx(
          'tabular mt-1 font-display leading-none font-semibold',
          sizes[size],
          unavailable ? 'text-ink-muted' : highlight ? 'text-trophy-400' : 'text-ink',
        )}
      >
        {value}
      </dd>
      {hint && <dd className="mt-1 text-xs text-ink-muted">{hint}</dd>}
    </div>
  );
}

export function StatGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cx('grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4', className)}>{children}</dl>;
}

/** Explains the scope or limits of the data shown nearby. */
export function DataNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx('flex gap-2.5 rounded-md border border-line bg-surface-800/60 px-3 py-2.5 text-xs text-ink-secondary', className)}>
      <InfoIcon className="mt-px size-4 shrink-0 text-ink-muted" />
      <div className="space-y-1">{children}</div>
    </div>
  );
}

const buttonBase =
  'inline-flex items-center justify-center gap-2 rounded-md text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40';

export const buttonStyles = {
  primary: cx(buttonBase, 'bg-pitch-400 px-4 py-2.5 text-surface-950 hover:bg-pitch-300'),
  secondary: cx(buttonBase, 'border border-line-strong px-4 py-2.5 text-ink hover:border-pitch-500 hover:text-pitch-300'),
  ghost: cx(buttonBase, 'px-3 py-2 text-ink-secondary hover:bg-surface-800 hover:text-ink'),
};

/** Two or more mutually exclusive options (e.g. "As batter / As bowler"). */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-line-strong p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => onChange(option.value)}
          className={cx(
            'min-h-9 rounded px-3 text-xs font-semibold tracking-wide uppercase transition-colors',
            option.value === value ? 'bg-surface-700 text-ink' : 'text-ink-muted hover:text-ink',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
