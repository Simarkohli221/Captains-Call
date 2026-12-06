import { useState } from 'react';
import { EmptyState, ErrorState, LoadingRows } from '../../components/data-state';
import { SelectField } from '../../components/form';
import { Pagination } from '../../components/pagination';
import { Panel, SegmentedControl, Tag, cx } from '../../components/ui';
import type { Matchup, PageResponse } from '../../lib/api-types';
import { formatDecimal, formatInteger } from '../../lib/format';
import { Link } from '../../lib/router';
import { useApi, withQuery } from '../../lib/use-api';

type Role = 'batter' | 'bowler';
const SMALL_SAMPLE_BALLS = 30;
const PAGE_SIZE = 10;

const th = 'px-3 py-2 text-right text-[11px] font-semibold tracking-wider text-ink-muted uppercase';
const td = 'tabular px-3 py-2.5 text-right text-ink-secondary';

export function MatchupsPanel({ playerId, bats, bowls }: { playerId: string; bats: boolean; bowls: boolean }) {
  const [role, setRole] = useState<Role>(bats || !bowls ? 'batter' : 'bowler');
  const [minBalls, setMinBalls] = useState('12');
  const [sort, setSort] = useState('balls');
  const [page, setPage] = useState(1);

  const { data, error, loading, reload } = useApi<PageResponse<Matchup>>(
    withQuery(`/api/players/${playerId}/matchups`, { role, minBalls, sort, page, pageSize: PAGE_SIZE }),
  );

  const opponentLabel = role === 'batter' ? 'Bowler' : 'Batter';
  const change = (fn: () => void) => {
    fn();
    setPage(1);
  };

  return (
    <Panel
      title="Matchups"
      subtitle={
        role === 'batter'
          ? 'How this player has batted against individual bowlers'
          : 'How individual batters have fared against this player'
      }
      actions={
        <SegmentedControl<Role>
          label="Matchup perspective"
          value={role}
          onChange={(value) => change(() => setRole(value))}
          options={[
            { value: 'batter', label: 'As batter' },
            { value: 'bowler', label: 'As bowler' },
          ]}
        />
      }
      flush
    >
      <div className="grid gap-4 border-b border-line p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-3">
        <SelectField label="Minimum balls" value={minBalls} onChange={(e) => change(() => setMinBalls(e.target.value))}>
          <option value="0">Any</option>
          <option value="6">6+ balls</option>
          <option value="12">12+ balls</option>
          <option value="30">30+ balls</option>
          <option value="60">60+ balls</option>
        </SelectField>
        <SelectField label="Sort by" value={sort} onChange={(e) => change(() => setSort(e.target.value))}>
          <option value="balls">Most balls</option>
          <option value="runs">Most runs</option>
          <option value="dismissals">Most dismissals</option>
          <option value="strikeRate">Highest strike rate</option>
          <option value="economy">Highest economy</option>
        </SelectField>
      </div>

      <div className="p-4 sm:p-5">
        {error && !data ? (
          <ErrorState error={error} onRetry={reload} compact />
        ) : !data ? (
          <LoadingRows rows={4} label="Loading matchups" />
        ) : data.data.length === 0 ? (
          <EmptyState title="No matchups at this threshold">
            {minBalls === '0'
              ? `No ${role === 'batter' ? 'batting' : 'bowling'} matchups are recorded for this player.`
              : 'Lower the minimum balls to see smaller samples.'}
          </EmptyState>
        ) : (
          <div className="space-y-4">
            <div className={cx('-mx-4 overflow-x-auto sm:-mx-5', loading && 'opacity-60')}>
              <table className="w-full min-w-[640px] text-sm">
                <caption className="sr-only">Matchups {role === 'batter' ? 'as batter' : 'as bowler'}</caption>
                <thead className="border-y border-line">
                  <tr>
                    <th scope="col" className={cx(th, 'pl-4 text-left sm:pl-5')}>
                      {opponentLabel}
                    </th>
                    <th scope="col" className={th} title="Balls faced (wides excluded)">
                      Balls
                    </th>
                    <th scope="col" className={th}>Runs</th>
                    <th scope="col" className={th} title="Dismissals credited to the bowler (run outs excluded)">
                      Outs
                    </th>
                    <th scope="col" className={th}>SR</th>
                    <th scope="col" className={th} title="Runs conceded per over">
                      Econ
                    </th>
                    <th scope="col" className={th}>Dots</th>
                    <th scope="col" className={cx(th, 'pr-4 sm:pr-5')}>
                      4s/6s
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.data.map((m) => {
                    const opponent = role === 'batter' ? m.bowler : m.batter;
                    const small = m.ballsFaced < SMALL_SAMPLE_BALLS;
                    return (
                      <tr key={opponent.id}>
                        <td className="px-3 py-2.5 pl-4 sm:pl-5">
                          <Link to={`/players/${opponent.id}`} className="font-medium text-ink hover:text-pitch-300 hover:underline">
                            {opponent.name}
                          </Link>
                          {small && (
                            <Tag tone="outline" className="ml-2 align-middle">
                              Small sample
                            </Tag>
                          )}
                        </td>
                        <td className={cx(td, 'text-ink')}>{formatInteger(m.ballsFaced)}</td>
                        <td className={td}>{formatInteger(m.runs)}</td>
                        <td className={cx(td, m.dismissals > 0 && 'font-semibold text-ink')}>{m.dismissals}</td>
                        <td className={td}>{formatDecimal(m.strikeRate)}</td>
                        <td className={td}>{formatDecimal(m.economy)}</td>
                        <td className={td}>{m.dotBalls}</td>
                        <td className={cx(td, 'pr-4 sm:pr-5')}>
                          {m.fours}/{m.sixes}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination pagination={data.pagination} itemLabel="matchups" busy={loading} onPageChange={setPage} />
            <p className="text-xs text-ink-muted">
              Matchups with fewer than {SMALL_SAMPLE_BALLS} balls are marked as small samples. Short head-to-heads can be
              misleading. &ldquo;Outs&rdquo; counts only dismissals credited to the bowler.
            </p>
          </div>
        )}
      </div>
    </Panel>
  );
}
