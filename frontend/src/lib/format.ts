/** Display formatting. Missing values render as 'N/A', never as 0. */

export const NOT_AVAILABLE = 'N/A';

const integer = new Intl.NumberFormat('en-GB');
const compact = new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 });

export function formatInteger(value: number | null | undefined): string {
  return value === null || value === undefined ? NOT_AVAILABLE : integer.format(value);
}

export function formatCompact(value: number | null | undefined): string {
  return value === null || value === undefined ? NOT_AVAILABLE : compact.format(value);
}

/** Ratios from the API are already rounded to 2 dp; keep that precision. */
export function formatDecimal(value: number | null | undefined, digits = 2): string {
  return value === null || value === undefined ? NOT_AVAILABLE : value.toFixed(digits);
}

export function formatPercent(value: number | null | undefined): string {
  return value === null || value === undefined ? NOT_AVAILABLE : `${value.toFixed(1)}%`;
}

/** Legal balls in scorecard notation: 13 -> '2.1'. */
export function formatOvers(legalBalls: number | null | undefined): string {
  if (legalBalls === null || legalBalls === undefined) return NOT_AVAILABLE;
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function runRate(runs: number, legalBalls: number): string {
  return legalBalls === 0 ? NOT_AVAILABLE : ((runs * 6) / legalBalls).toFixed(2);
}

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const yearFormat = new Intl.DateTimeFormat('en-GB', { year: 'numeric', timeZone: 'UTC' });

/** API dates are 'YYYY-MM-DD' calendar dates; format them in UTC so they never shift a day. */
export function formatDate(iso: string | null | undefined): string {
  return iso ? dateFormat.format(new Date(`${iso}T00:00:00Z`)) : NOT_AVAILABLE;
}

/** Full ISO timestamps (e.g. lockedAt, evaluatedAt): the UTC calendar date, formatted like formatDate. */
export function formatTimestampDate(iso: string | null | undefined): string {
  return iso ? formatDate(iso.slice(0, 10)) : NOT_AVAILABLE;
}

export function formatYear(iso: string | null | undefined): string {
  return iso ? yearFormat.format(new Date(`${iso}T00:00:00Z`)) : NOT_AVAILABLE;
}

export function formatSpan(from: string | null | undefined, to: string | null | undefined): string {
  if (!from || !to) return NOT_AVAILABLE;
  const a = formatYear(from);
  const b = formatYear(to);
  return a === b ? a : `${a}–${b}`;
}

export function genderLabel(gender: string | null | undefined): string | null {
  if (gender === 'male') return "Men's";
  if (gender === 'female') return "Women's";
  return null;
}

export function statusLabel(status: string): string {
  switch (status) {
    case 'completed':
      return 'Completed';
    case 'no_result':
      return 'No result';
    case 'abandoned':
      return 'Abandoned';
    default:
      return status.replace(/_/g, ' ');
  }
}

export function formatLabel(format: string): string {
  return format === 't20' ? 'T20' : format.toUpperCase();
}

export function datasetLabel(dataset: string | null | undefined): string | null {
  if (dataset === 't20s') return 'T20 International';
  if (dataset === 'ipl') return 'IPL';
  return dataset ?? null;
}

/**
 * Scorecard dismissal text. Cricsheet records the fielder, but the imported
 * schema stores only the kind and the bowler, so catches show no fielder name.
 */
export function dismissalText(kind: string, bowlerName: string | null): string {
  const b = bowlerName ? `b ${bowlerName}` : '';
  switch (kind) {
    case 'bowled':
      return b;
    case 'lbw':
      return `lbw ${b}`;
    case 'caught and bowled':
      return bowlerName ? `c & b ${bowlerName}` : 'caught and bowled';
    case 'caught':
      return bowlerName ? `caught, ${b}` : 'caught';
    case 'stumped':
      return bowlerName ? `stumped, ${b}` : 'stumped';
    case 'hit wicket':
      return bowlerName ? `hit wicket, ${b}` : 'hit wicket';
    default:
      return kind;
  }
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${formatInteger(count)} ${count === 1 ? singular : pluralForm}`;
}
