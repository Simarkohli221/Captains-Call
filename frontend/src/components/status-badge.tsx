export type StatusTone = 'positive' | 'negative' | 'neutral' | 'pending';

const toneStyles: Record<StatusTone, { badge: string; dot: string }> = {
  positive: { badge: 'bg-pitch-950 text-pitch-300 ring-pitch-600/40', dot: 'bg-pitch-400' },
  negative: { badge: 'bg-leather-950 text-leather-400 ring-leather-400/30', dot: 'bg-leather-400' },
  neutral: { badge: 'bg-trophy-950 text-trophy-400 ring-trophy-400/30', dot: 'bg-trophy-400' },
  pending: {
    badge: 'bg-surface-700 text-ink-secondary ring-line-strong',
    dot: 'bg-ink-muted animate-pulse',
  },
};

interface StatusBadgeProps {
  tone: StatusTone;
  label: string;
}

export function StatusBadge({ tone, label }: StatusBadgeProps) {
  const styles = toneStyles[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${styles.badge}`}
    >
      <span aria-hidden className={`size-1.5 rounded-full ${styles.dot}`} />
      {label}
    </span>
  );
}
