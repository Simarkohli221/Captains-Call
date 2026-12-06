import { Panel, Stat, StatGrid, cx } from '../../components/ui';
import type { FormMatch, RecentForm } from '../../lib/api-types';
import { formatDate, formatDecimal, formatInteger, formatOvers } from '../../lib/format';
import { Link } from '../../lib/router';

/** Runs per match, oldest → newest. Bars only for matches where the player batted. */
function RunsChart({ matches }: { matches: FormMatch[] }) {
  const ordered = [...matches].reverse();
  const max = Math.max(...ordered.map((m) => m.batting?.runs ?? 0), 1);
  if (!ordered.some((m) => m.batting)) return null;
  return (
    <figure className="space-y-2">
      <figcaption className="text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
        Runs per match, oldest to newest
      </figcaption>
      <ol className="flex h-36 items-end gap-1.5 border-b border-line-strong" aria-label="Runs in recent matches">
        {ordered.map((m) => {
          const runs = m.batting?.runs;
          const label = m.batting
            ? `${formatDate(m.date)} v ${m.opponent}: ${runs}${m.batting.dismissed ? '' : ' not out'} off ${m.batting.balls_faced}`
            : `${formatDate(m.date)} v ${m.opponent}: did not bat`;
          return (
            <li key={m.match_id} className="flex h-full flex-1 flex-col justify-end" title={label}>
              <span className="sr-only">{label}</span>
              {m.batting ? (
                <>
                  <span aria-hidden className="tabular mb-1 text-center text-[10px] text-ink-secondary">
                    {runs}
                    {!m.batting.dismissed && '*'}
                  </span>
                  <span
                    aria-hidden
                    className={cx('w-full rounded-t-sm', m.batting.dismissed ? 'bg-pitch-600' : 'bg-pitch-400')}
                    style={{ height: `${Math.max(((runs ?? 0) / max) * 100, 2)}%` }}
                  />
                </>
              ) : (
                <span aria-hidden className="mb-1 text-center text-[10px] text-ink-muted">
                  DNB
                </span>
              )}
            </li>
          );
        })}
      </ol>
      <p className="text-xs text-ink-muted">* not out · DNB = did not bat</p>
    </figure>
  );
}

export function RecentFormPanel({ form }: { form: RecentForm | null }) {
  if (!form || form.matches.length === 0) {
    return (
      <Panel title="Recent form">
        <p className="text-sm text-ink-muted">Recent form is not available for this player.</p>
      </Panel>
    );
  }
  const last5 = form.last_5;
  return (
    <Panel
      title="Recent form"
      subtitle={`Last ${form.matches.length} matches in the dataset by match date, most recent ${formatDate(form.matches[0]?.date)}`}
    >
      <div className="space-y-6">
        <div>
          <p className="mb-3 text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
            Last {last5.matches} matches
          </p>
          <StatGrid>
            <Stat label="Runs" value={formatInteger(last5.runs)} hint={`${last5.batting_innings} innings`} />
            <Stat label="Strike rate" value={formatDecimal(last5.strike_rate)} />
            <Stat label="Wickets" value={formatInteger(last5.wickets)} hint={`${last5.bowling_innings} innings bowled`} />
            <Stat label="Economy" value={formatDecimal(last5.economy)} />
          </StatGrid>
        </div>

        <RunsChart matches={form.matches} />

        <div className="-mx-4 overflow-x-auto sm:-mx-5">
          <table className="w-full min-w-[520px] text-sm">
            <caption className="sr-only">Recent matches</caption>
            <thead className="border-y border-line">
              <tr className="text-[11px] tracking-wider text-ink-muted uppercase">
                <th scope="col" className="px-4 py-2 text-left font-semibold sm:pl-5">
                  Match
                </th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">
                  Batting
                </th>
                <th scope="col" className="px-4 py-2 text-right font-semibold sm:pr-5">
                  Bowling
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {form.matches.map((m) => (
                <tr key={m.match_id}>
                  <td className="px-4 py-2.5 sm:pl-5">
                    <Link to={`/matches/${m.match_id}`} className="font-medium text-ink hover:text-pitch-300 hover:underline">
                      v {m.opponent}
                    </Link>
                    <span className="block text-xs text-ink-muted">
                      {formatDate(m.date)}
                      {m.competition && ` · ${m.competition}`}
                    </span>
                  </td>
                  <td className="tabular px-3 py-2.5 text-right">
                    {m.batting ? (
                      <span className="text-ink">
                        {m.batting.runs}
                        {!m.batting.dismissed && '*'}{' '}
                        <span className="text-ink-muted">({m.batting.balls_faced})</span>
                      </span>
                    ) : (
                      <span className="text-ink-muted">Did not bat</span>
                    )}
                  </td>
                  <td className="tabular px-4 py-2.5 text-right sm:pr-5">
                    {m.bowling ? (
                      <span className="text-ink">
                        {m.bowling.wickets}/{m.bowling.runs_conceded}{' '}
                        <span className="text-ink-muted">({formatOvers(m.bowling.balls)})</span>
                      </span>
                    ) : (
                      <span className="text-ink-muted">Did not bowl</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Panel>
  );
}
