import { DebouncedInput, SelectField, TextField } from '../../components/form';
import { buttonStyles } from '../../components/ui';
import type { DataResponse, MatchFilterOptions } from '../../lib/api-types';
import { formatLabel } from '../../lib/format';
import { useApi } from '../../lib/use-api';

export interface MatchFilterValues {
  search: string;
  competition: string;
  team: string;
  format: string;
  gender: string;
  from: string;
  to: string;
}

export const FILTER_KEYS: Array<keyof MatchFilterValues> = ['search', 'competition', 'team', 'format', 'gender', 'from', 'to'];

/**
 * Filter controls. Competition and team suggestions come from the data
 * (/api/matches/filters); both match exactly, so a suggestion should be picked.
 */
export function MatchFilters({
  values,
  onChange,
  onReset,
}: {
  values: MatchFilterValues;
  onChange: (key: keyof MatchFilterValues, value: string) => void;
  onReset: () => void;
}) {
  const { data } = useApi<DataResponse<MatchFilterOptions>>('/api/matches/filters');
  const options = data?.data;
  const active = FILTER_KEYS.some((key) => values[key] !== '');
  const invalidRange = values.from !== '' && values.to !== '' && values.from > values.to;

  return (
    <form
      role="search"
      aria-label="Filter matches"
      onSubmit={(event) => event.preventDefault()}
      className="grid gap-4 rounded-lg border border-line bg-surface-900 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-4"
    >
      <div className="sm:col-span-2">
        <DebouncedInput
          label="Search"
          search
          placeholder="Team, competition, venue or city"
          value={values.search}
          minLength={2}
          onCommit={(value) => onChange('search', value)}
        />
      </div>
      <DebouncedInput
        label="Competition"
        list="competition-options"
        placeholder="e.g. Indian Premier League"
        value={values.competition}
        onCommit={(value) => onChange('competition', value)}
      />
      <DebouncedInput
        label="Team"
        list="team-options"
        placeholder="e.g. India"
        value={values.team}
        onCommit={(value) => onChange('team', value)}
      />
      <datalist id="competition-options">
        {options?.competitions.map((c) => <option key={c.value} value={c.value} />)}
      </datalist>
      <datalist id="team-options">
        {options?.teams.map((t) => <option key={t.value} value={t.value} />)}
      </datalist>

      <SelectField label="Format" value={values.format} onChange={(event) => onChange('format', event.target.value)}>
        <option value="">All formats</option>
        {options?.formats.map((f) => (
          <option key={f.value} value={f.value}>
            {formatLabel(f.value)} ({f.matches.toLocaleString('en-GB')})
          </option>
        ))}
      </SelectField>
      <SelectField label="Category" value={values.gender} onChange={(event) => onChange('gender', event.target.value)}>
        <option value="">Men&rsquo;s and women&rsquo;s</option>
        <option value="male">Men&rsquo;s</option>
        <option value="female">Women&rsquo;s</option>
      </SelectField>
      <TextField
        label="From"
        type="date"
        value={values.from}
        min={options?.dateRange.from ?? undefined}
        max={options?.dateRange.to ?? undefined}
        onChange={(event) => onChange('from', event.target.value)}
      />
      <TextField
        label="To"
        type="date"
        value={values.to}
        min={options?.dateRange.from ?? undefined}
        max={options?.dateRange.to ?? undefined}
        onChange={(event) => onChange('to', event.target.value)}
        hint={invalidRange ? <span className="text-leather-400">“To” is before “From”</span> : undefined}
      />

      {active && (
        <div className="flex justify-end sm:col-span-2 lg:col-span-4">
          <button type="button" onClick={onReset} className={buttonStyles.ghost}>
            Clear all filters
          </button>
        </div>
      )}
    </form>
  );
}
